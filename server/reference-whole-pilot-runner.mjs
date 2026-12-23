// One owner-approved public-case calibration. Never registered with HTTP.
// Reuse the existing operator gate and metered reference provider.
import {existsSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {dailyLimit,usagePath} from './provider-usage.mjs';
import {openAIRate} from './provider-meter.mjs';
import {requestReferencePlanPilot} from './providers.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {wholeReferencePilotModelInput,wholeReferencePilotPlan,wholeReferencePilotReport} from './reference-whole-pilot-report.mjs';

import {liveCalibration,calibrationRun,REHEARSAL,ORIGINAL_RUN,selectWholePilot} from './reference-whole-pilot-selection.mjs';
import {calibrationApproval,readSecondPilotApproval} from './reference-whole-pilot-approval.mjs';
const OPERATED_WEB=Symbol('approved operator web');
export {ORIGINAL_RUN as APPROVED_WHOLE_PILOT_RUN} from './reference-whole-pilot-selection.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const errorCode=error=>typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PILOT_FAILED';

export function wholePilotPreflight(env=process.env){
 const plan=wholeReferencePilotPlan(env);
 const rates=plan.model===null?null:openAIRate(env,plan.model);
 const dir=env.RIHLA_REFERENCE_PILOT_DIR;
 return {plan,approvedRunId:selectWholePilot(env).runId,
  configuration:{explicitEnablement:env.RIHLA_REFERENCE_PILOT==='1',
   keyConfigured:typeof env.OPENAI_API_KEY==='string'&&Boolean(env.OPENAI_API_KEY.trim()),dailyLimit:dailyLimit('openai',env),
   rates,absoluteReportDirectory:typeof dir==='string'&&isAbsolute(dir),
   explicitUsageDatabase:typeof env.RIHLA_USAGE_DB==='string'&&isAbsolute(env.RIHLA_USAGE_DB)},
  requestFingerprint:plan.requestBody===null?null:digest(plan.requestBody),networkExecuted:false};
}
function approvalForRun(preflight,env,runId,fetcher,entry){
 if(runId!==ORIGINAL_RUN&&fetcher!==globalThis.fetch&&
  (env.RIHLA_WHOLE_SOL_LIVE_WEB==='1'||existsSync(join(env.RIHLA_REFERENCE_PILOT_DIR,runId+'.approval.json')))){
  throw fail('PILOT_LIVE_DIRECTORY_REHEARSAL_FORBIDDEN');
 }
 let approval=null;
 if(liveCalibration(env)){
  approval=calibrationApproval(env,preflight,fetcher);
  if(!approval)throw fail('PILOT_OWNER_APPROVAL_REQUIRED');
 }else if(runId!==ORIGINAL_RUN&&fetcher===globalThis.fetch){
  if(entry!==OPERATED_WEB)throw fail('PILOT_WEB_ENTRY_REQUIRED');
  approval=readSecondPilotApproval(env,preflight);
  if(!approval)throw fail('PILOT_OWNER_APPROVAL_REQUIRED');
 }
 return approval;
}
function validate(preflight,env,runId,fetcher,ledger,entry){
 if(calibrationRun(runId)&&(entry!==OPERATED_WEB||(!liveCalibration(env)&&(fetcher!==env[REHEARSAL]||fetcher===globalThis.fetch)))){
  throw fail('PILOT_RUN_NOT_APPROVED');
 }
 if(runId!==preflight.approvedRunId)throw fail('PILOT_RUN_NOT_APPROVED');
 const {plan,configuration:c}=preflight;
 if(!c.explicitEnablement||!c.keyConfigured||plan.model===null||!c.dailyLimit||!c.absoluteReportDirectory||
  !c.explicitUsageDatabase||typeof fetcher!=='function'||fetcher!==globalThis.fetch&&!ledger)throw fail('PILOT_CONFIGURATION_REQUIRED');
 const approval=approvalForRun(preflight,env,runId,fetcher,entry);
 // A real operator run must use the configured persistent usage ledger.
 if(fetcher===globalThis.fetch&&ledger!==undefined)throw fail('PILOT_CONFIGURATION_REQUIRED');
 usagePath(env);
 return approval;
}
function exclusiveWrite(path,body){
 try{writeFileSync(path,JSON.stringify(body,null,2),{flag:'wx',mode:0o600,flush:true})}
 catch(error){throw fail(error.code==='EEXIST'?'PILOT_RUN_ALREADY_CLAIMED':'PILOT_REPORT_WRITE_FAILED')}
}
async function transport(env,fetcher,ledger,onDiagnostic){
 const {modelInput,ownedAppointments,tripDays}=wholeReferencePilotModelInput(env);
 const {task,strategy,version,fingerprint,instructions,format}=referenceWholeTaskDefinition();
 const raw=await requestReferencePlanPilot({...modelInput,ownedAppointments},{env,fetcher,ledger,tripDays,instructions,format,onDiagnostic,pilotBudget:selectWholePilot(env).budget});
 return {identity:{task,strategy,version,fingerprint},raw};
}
export const runApprovedWholePilot=(runId,options)=>run(runId,options);
export const runApprovedWholePilotFromWeb=(runId,options)=>run(runId,options,OPERATED_WEB);
async function run(runId,{env=process.env,fetcher=globalThis.fetch,ledger}={},entry){
 // Snapshot configuration once; nothing in a model response can override it.
 const config={...env},preflight=wholePilotPreflight(config);
 const approval=validate(preflight,config,runId,fetcher,ledger,entry);
 const dir=config.RIHLA_REFERENCE_PILOT_DIR;
 const claimPath=join(dir,runId+'.claim.json'),resultPath=join(dir,runId+'.json');
 const {plan,requestFingerprint}=preflight;
 const calibration=calibrationRun(runId);
 const claim={runId,caseId:plan.caseId,...(calibration&&calibration.number!=='03'?{requestId:calibration.requestId}:{}),identity:plan.identity,model:plan.model,settings:plan.settings,
  requestFingerprint,transport:fetcher===globalThis.fetch?'configured_provider':'injected_test',
  ...(approval?{approvalRef:approval.decisionRef}:{}),status:'started',providerExecution:'unknown'};
 // Never delete, replace or retry this claim even if the process dies
 // after dispatch or the final report cannot be written.
 if(existsSync(resultPath))throw fail('PILOT_RUN_ALREADY_CLAIMED');
 exclusiveWrite(claimPath,claim);
 const started=performance.now();
 let report,transportDiagnostic={outcome:'not_observed',providerRequestId:null,httpStatus:null};
 try{
  const transportEnv=runId!==ORIGINAL_RUN&&fetcher!==globalThis.fetch?
   {...config,OPENAI_API_KEY:'synthetic-only'}:config;
  const response=await transport(transportEnv,fetcher,ledger,value=>{transportDiagnostic=value});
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
