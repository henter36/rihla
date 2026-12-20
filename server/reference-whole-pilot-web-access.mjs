// Internal adapter for the single approved public case. The trusted local
// operator host must authenticate its dedicated account on EVERY call.
// Not an HTTP route, general provider transport, or permission to dispatch.
import {isDeepStrictEqual} from 'node:util';
import {readSecondPilotApproval} from './reference-whole-pilot-approval.mjs';
import {ORIGINAL_RUN} from './reference-whole-pilot-selection.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {wholeReferencePilotCase} from './reference-whole-pilot-report.mjs';
import {runApprovedWholePilotFromWeb,wholePilotPreflight} from './reference-whole-pilot-runner.mjs';
import {replayWholeReferencePilot} from './reference-whole-pilot-replay.mjs';
import {wholePilotDirectory,readWholePilotArtifacts,matchesWholePilotBenchmark} from './reference-whole-pilot-artifacts.mjs';

export const WHOLE_PILOT_WEB_OWNER='whole-pilot-web-operator';
const fail=code=>Object.assign(new Error(code),{code});
const state=(requestId,status,dispatchAttempted=false)=>({requestId,status,
 dispatchAttempted,providerExecutionVerified:false,bookingExecuted:false});

function configReady(env,fetcher){
 const p=wholePilotPreflight(env),{configuration:c,plan}=p;
 if(p.approvedRunId!==ORIGINAL_RUN&&fetcher===globalThis.fetch&&!readSecondPilotApproval(env,p))return false;
 return c.explicitEnablement&&c.keyConfigured&&plan.model!==null&&Boolean(c.dailyLimit)&&
  c.absoluteReportDirectory&&c.explicitUsageDatabase;
}
function reportView(pair,{requestId,env,expectedTransport,fresh=null,dispatchAttempted=false}){
 if(pair.claimText===null||pair.reportText===null)return state(requestId,'unknown_outcome',dispatchAttempted);
 let replay;
 try{replay=replayWholeReferencePilot(pair.claimText,pair.reportText,{env})}
 catch{return state(requestId,'unknown_outcome',dispatchAttempted)}
 const source=fresh!==null&&isDeepStrictEqual(fresh,JSON.parse(pair.reportText))?'new_response':'recorded_report';
 const {projection,result,metrics,claimSha256,reportSha256,recordedTransport,recordedModel,reportedModel,recordedSearchObserved}=replay;
 const evidence={...state(requestId,result,dispatchAttempted),source,claimSha256,reportSha256,recordedTransport,
  recordedModel,reportedModel,recordedSearchObserved,independentReview:'pending'};
 // The claim/report names are shared to prevent a second dispatch, but
 // their contents must never seed the other transport's trip ledger.
 if(recordedTransport!==expectedTransport){
  return {...evidence,status:'review_needed',reason:'pilot_transport_mismatch'};
 }
 if(result==='conditional_draft'&&!matchesWholePilotBenchmark(metrics)){
  return {...evidence,status:'review_needed',reason:'pilot_context_review'};
 }
 // Internal handoff, not a client envelope. The host must publish/validate
 // the conditional draft through the owner-bound ledger before returning it.
 return {...evidence,projection};
}
export function createWholePilotWebAccess({env=process.env,ownerId,authorize,fetcher=globalThis.fetch,ledger}={}){
 if(ownerId!==WHOLE_PILOT_WEB_OWNER||typeof authorize!=='function')throw fail('PILOT_WEB_OPERATOR_REQUIRED');
 const config={...env},directory=wholePilotDirectory(config);
 config.RIHLA_REFERENCE_PILOT_DIR=directory;
 const expected=wholeReferencePilotCase(config).input,requestId=expected.requestId;
 const normalized=referenceWholeInput(expected),runId=wholePilotPreflight(config).approvedRunId;
 const expectedTransport=fetcher===globalThis.fetch?'configured_provider':'injected_test';
 let running=false;
 function requireOwner(){
  // Authorizer comes from trusted host/session scope, not the HTTP body.
  if(authorize(ownerId)!==true)throw fail('PILOT_WEB_OPERATOR_REQUIRED');
 }
 function read(){
  if(wholePilotDirectory(config)!==directory)throw fail('PILOT_WEB_DIRECTORY_CHANGED');
  return readWholePilotArtifacts(config,{allowMissing:true});
 }
 function inspect(pair){
  if(pair.claimText===null&&pair.reportText===null)return state(requestId,configReady(config,fetcher)?'ready':'unavailable');
  return reportView(pair,{requestId,env:config,expectedTransport});
 }
 function recover(requestId){
  requireOwner();
  if(requestId!==expected.requestId)throw fail('PILOT_WEB_CONTEXT_MISMATCH');
  return running?state(expected.requestId,'running'):inspect(read());
 }
 async function start(input){
  requireOwner();
  if(!isDeepStrictEqual(referenceWholeInput(input),normalized))throw fail('PILOT_WEB_CONTEXT_MISMATCH');
  if(running)return state(expected.requestId,'running');
  const before=inspect(read());
  if(before.status!=='ready')return before;
  running=true;
  try{
   const report=await runApprovedWholePilotFromWeb(runId,{env:config,fetcher,ledger});
   requireOwner();
   return reportView(read(),{requestId,env:config,expectedTransport,fresh:report,dispatchAttempted:true});
  }catch(error){
   // An exclusive claim won by another process is never an invitation to
   // re-dispatch. A process/read failure after claim remains recoverable.
   requireOwner();
   if(error?.code==='PILOT_RUN_ALREADY_CLAIMED'||error?.code==='PILOT_REPORT_WRITE_FAILED'){
    const recovered=inspect(read());
    return recovered.status==='ready'?state(requestId,'unknown_outcome'):recovered;
   }
   throw error;
  }finally{running=false}
 }
 return Object.freeze({start,recover,requestId:expected.requestId});
}
