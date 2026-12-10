// The approved $4 envelope spans all pilot runs/days in the shared usage DB.
// Reservation is made before the provider attempt; unknown outcomes keep it.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
const fail=code=>Object.assign(new Error(code),{code});
const approvedCapMicros=4000000;
const positive=n=>Number.isSafeInteger(n)&&n>0;
const micros=n=>Math.ceil(n*1000000);
export function pilotBudgetConfig(env,rates){
 const raw=env.RIHLA_PILOT_USD_CAP,bound=env.RIHLA_PILOT_INPUT_TOKEN_BOUND;
 if(!rates)throw fail('PILOT_RATES_REQUIRED');
 if(typeof raw!=='string'||!/^\d+(?:\.\d{1,6})?$/.test(raw)||!positive(micros(Number(raw)))||micros(Number(raw))>approvedCapMicros)throw fail('PILOT_USD_CAP_INVALID');
 if(typeof bound!=='string'||!/^\d+$/.test(bound)||!positive(Number(bound)))throw fail('PILOT_INPUT_BOUND_REQUIRED');
 return {capMicros:micros(Number(raw)),inputTokenBound:Number(bound),rates};
}
export function pilotRequestEnvelope(descriptor,model,config){
 let request;
 try{
  const [url,,body]=JSON.parse(descriptor);
  if(url!=='https://api.openai.com/v1/responses'){throw fail('PILOT_REQUEST_INVALID')}
  request=JSON.parse(body);
 }catch{throw fail('PILOT_REQUEST_INVALID')}
 if(request.model!==model||request.store!==false||!positive(request.max_output_tokens)||!positive(request.max_tool_calls)||request.tools?.length!==1||request.tools[0].type!=='web_search')throw fail('PILOT_REQUEST_INVALID');
 const {rates,inputTokenBound}=config;
 const inputRate=Math.max(rates.inputUsdPerMillion,rates.cachedUsdPerMillion);
 const searchMicros=micros(request.max_tool_calls*rates.searchUsdPerCall);
 const maximum= Math.ceil(inputTokenBound*inputRate+request.max_output_tokens*rates.outputUsdPerMillion)+searchMicros;
 if(!Number.isSafeInteger(maximum)||maximum<0)throw fail('PILOT_REQUEST_INVALID');
 return {maximum,searchMicros,inputRate,outputRate:rates.outputUsdPerMillion,inputTokenBound,outputTokenBound:request.max_output_tokens};
}
export function openPilotBudget(path,config){
 const db=new DatabaseSync(path);
 db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS v3_pilot_budget(id TEXT PRIMARY KEY, reserved_micros INTEGER NOT NULL, charged_micros INTEGER NOT NULL, outcome TEXT NOT NULL, estimate_micros INTEGER);');
 const totals=()=>db.prepare("SELECT COALESCE(SUM(charged_micros),0) AS used,COALESCE(SUM(estimate_micros),0) AS estimated,COUNT(*) AS attempts,COALESCE(SUM(CASE WHEN outcome='bound_exceeded' THEN 1 ELSE 0 END),0) AS violations FROM v3_pilot_budget").get();
 return {
  reserve(envelope){
   const id=randomUUID();
   db.exec('BEGIN IMMEDIATE');
   try{
    const t=totals();
    if(t.violations)throw fail('PILOT_COST_BOUND_EXCEEDED');
    if(t.used+envelope.maximum>config.capMicros)throw fail('PILOT_USD_CAP_REACHED');
    db.prepare("INSERT INTO v3_pilot_budget VALUES(?,?,?,'pending',NULL)").run(id,envelope.maximum,envelope.maximum);
    db.exec('COMMIT');return id;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  finish(id,envelope,outcome,metrics={}){
   // Visible search calls are not necessarily billable searches. Retain the
   // whole search allowance even when a response supplies token counts.
   const complete=outcome==='response'&&Number.isSafeInteger(metrics.inputTokens)&&metrics.inputTokens>=0&&Number.isSafeInteger(metrics.outputTokens)&&metrics.outputTokens>=0;
   const estimate=typeof metrics.estimatedUsd==='number'&&Number.isFinite(metrics.estimatedUsd)&&metrics.estimatedUsd>=0?micros(metrics.estimatedUsd):null;
   const charged=complete?Math.max(estimate??0,Math.ceil(metrics.inputTokens*envelope.inputRate+metrics.outputTokens*envelope.outputRate)+envelope.searchMicros):envelope.maximum;
   const exceeded=charged>envelope.maximum||complete&&(metrics.inputTokens>envelope.inputTokenBound||metrics.outputTokens>envelope.outputTokenBound);
   const row=db.prepare("UPDATE v3_pilot_budget SET charged_micros=?,outcome=?,estimate_micros=? WHERE id=? AND outcome='pending'").run(exceeded?Math.max(charged,envelope.maximum):charged,exceeded?'bound_exceeded':outcome,estimate,id);
   if(row.changes!==1)throw fail('PILOT_BUDGET_STATE_INVALID');
   if(exceeded)throw fail('PILOT_COST_BOUND_EXCEEDED');
  },
  report(){const t=totals();return {capUsd:config.capMicros/1000000,committedUsd:t.used/1000000,estimatedReportedUsd:t.estimated/1000000,attempts:t.attempts,boundViolations:t.violations,remainingUsd:Math.max(0,config.capMicros-t.used)/1000000,estimateNotInvoice:true}},
  close(){db.close()}
 };
}
