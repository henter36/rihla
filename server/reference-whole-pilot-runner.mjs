// One owner-approved public-case calibration. Never registered with HTTP.
// Reuse the existing operator gate and metered reference provider.
import {existsSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {dailyLimit,usagePath} from './provider-usage.mjs';
import {openAIRate} from './provider-meter.mjs';
import {requestReferencePlanPilot} from './providers.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {wholeReferencePilotCase,wholeReferencePilotPlan,wholeReferencePilotReport} from './reference-whole-pilot-report.mjs';

export const APPROVED_WHOLE_PILOT_RUN='MAD-SEV-WHOLE-01-7852805647';
const fail=code=>Object.assign(new Error(code),{code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const errorCode=error=>typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PILOT_FAILED';

export function wholePilotPreflight(env=process.env){
 const plan=wholeReferencePilotPlan(env);
 const rates=plan.model===null?null:openAIRate(env,plan.model);
 const dir=env.RIHLA_REFERENCE_PILOT_DIR;
 return {plan,approvedRunId:APPROVED_WHOLE_PILOT_RUN,
  configuration:{explicitEnablement:env.RIHLA_REFERENCE_PILOT==='1',
   keyConfigured:typeof env.OPENAI_API_KEY==='string'&&Boolean(env.OPENAI_API_KEY.trim()),dailyLimit:dailyLimit('openai',env),
   rates,absoluteReportDirectory:typeof dir==='string'&&isAbsolute(dir),
   explicitUsageDatabase:typeof env.RIHLA_USAGE_DB==='string'&&isAbsolute(env.RIHLA_USAGE_DB)},
  requestFingerprint:plan.requestBody===null?null:digest(plan.requestBody),networkExecuted:false};
}
function validate(preflight,env,runId,fetcher,ledger){
 if(runId!==APPROVED_WHOLE_PILOT_RUN)throw fail('PILOT_RUN_NOT_APPROVED');
 const {plan,configuration:c}=preflight;
 if(!c.explicitEnablement||!c.keyConfigured||plan.model===null||!c.dailyLimit||!c.absoluteReportDirectory||
  !c.explicitUsageDatabase||typeof fetcher!=='function'||fetcher!==globalThis.fetch&&!ledger)throw fail('PILOT_CONFIGURATION_REQUIRED');
 // A real operator run must use the configured persistent usage ledger.
 if(fetcher===globalThis.fetch&&ledger!==undefined)throw fail('PILOT_CONFIGURATION_REQUIRED');
 usagePath(env);
}
function exclusiveWrite(path,body){
 try{writeFileSync(path,JSON.stringify(body,null,2),{flag:'wx',mode:0o600,flush:true})}
 catch(error){throw fail(error.code==='EEXIST'?'PILOT_RUN_ALREADY_CLAIMED':'PILOT_REPORT_WRITE_FAILED')}
}
async function transport(env,fetcher,ledger,onDiagnostic){
 const {input}=wholeReferencePilotCase();
 const {modelInput,ownedAppointments,tripDays}=referenceWholeInput(input);
 const {task,strategy,version,fingerprint,instructions,format}=referenceWholeTaskDefinition();
 const raw=await requestReferencePlanPilot({...modelInput,ownedAppointments},{env,fetcher,ledger,tripDays,instructions,format,onDiagnostic});
 return {identity:{task,strategy,version,fingerprint},raw};
}
export async function runApprovedWholePilot(runId,{env=process.env,fetcher=globalThis.fetch,ledger}={}){
 // Snapshot configuration once; nothing in a model response can override it.
 const config={...env},preflight=wholePilotPreflight(config);
 validate(preflight,config,runId,fetcher,ledger);
 const dir=config.RIHLA_REFERENCE_PILOT_DIR;
 const claimPath=join(dir,runId+'.claim.json'),resultPath=join(dir,runId+'.json');
 const {plan,requestFingerprint}=preflight;
 const claim={runId,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,
  requestFingerprint,transport:fetcher===globalThis.fetch?'configured_provider':'injected_test',
  status:'started',providerExecution:'unknown'};
 // Never delete, replace or retry this claim even if the process dies
 // after dispatch or the final report cannot be written.
 if(existsSync(resultPath))throw fail('PILOT_RUN_ALREADY_CLAIMED');
 exclusiveWrite(claimPath,claim);
 const started=performance.now();
 let report,transportDiagnostic={outcome:'not_observed',providerRequestId:null,httpStatus:null};
 try{
  const response=await transport(config,fetcher,ledger,value=>{transportDiagnostic=value});
  const measured=wholeReferencePilotReport(response,{env:config,elapsedMs:Math.round(performance.now()-started)});
  report={...claim,status:'reported',...measured,providerExecution:'response_returned'};
 }catch(error){
  report={...claim,status:'failed_or_unknown',elapsedMs:Math.round(performance.now()-started),errorCode:errorCode(error)};
 }
 // The report is operator-only; never store raw headers, exception text or body here.
 report.transportDiagnostic=transportDiagnostic;
 exclusiveWrite(resultPath,report);
 return report;
}
