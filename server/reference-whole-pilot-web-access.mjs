// Internal adapter for the single approved public case. The trusted local
// operator host must authenticate its dedicated account on EVERY call.
// Not an HTTP route, general provider transport, or permission to dispatch.
import {isDeepStrictEqual} from 'node:util';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {wholeReferencePilotCase} from './reference-whole-pilot-report.mjs';
import {APPROVED_WHOLE_PILOT_RUN,runApprovedWholePilot,wholePilotPreflight} from './reference-whole-pilot-runner.mjs';
import {replayWholeReferencePilot} from './reference-whole-pilot-replay.mjs';
import {wholePilotDirectory,readWholePilotArtifacts,matchesWholePilotBenchmark} from './reference-whole-pilot-artifacts.mjs';

export const WHOLE_PILOT_WEB_OWNER='whole-pilot-web-operator';
const expected=wholeReferencePilotCase().input;
const normalized=referenceWholeInput(expected);
const fail=code=>Object.assign(new Error(code),{code});
const state=(status,dispatchAttempted=false)=>({requestId:expected.requestId,status,
 dispatchAttempted,providerExecutionVerified:false,bookingExecuted:false});

function configReady(env){
 const {configuration:c,plan}=wholePilotPreflight(env);
 return c.explicitEnablement&&c.keyConfigured&&plan.model!==null&&Boolean(c.dailyLimit)&&
  c.absoluteReportDirectory&&c.explicitUsageDatabase;
}
function reportView(pair,{fresh=null,dispatchAttempted=false}={}){
 if(pair.claimText===null||pair.reportText===null)return state('unknown_outcome',dispatchAttempted);
 let replay;
 try{replay=replayWholeReferencePilot(pair.claimText,pair.reportText)}
 catch{return state('unknown_outcome',dispatchAttempted)}
 const source=fresh!==null&&isDeepStrictEqual(fresh,JSON.parse(pair.reportText))?'new_response':'recorded_report';
 const {projection,result,metrics,claimSha256,reportSha256,recordedTransport,recordedModel,reportedModel,recordedSearchObserved}=replay;
 const evidence={...state(result,dispatchAttempted),source,claimSha256,reportSha256,recordedTransport,
  recordedModel,reportedModel,recordedSearchObserved,independentReview:'pending'};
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
  if(pair.claimText===null&&pair.reportText===null)return state(configReady(config)?'ready':'unavailable');
  return reportView(pair);
 }
 function recover(requestId){
  requireOwner();
  if(requestId!==expected.requestId)throw fail('PILOT_WEB_CONTEXT_MISMATCH');
  return running?state('running'):inspect(read());
 }
 async function start(input){
  requireOwner();
  if(!isDeepStrictEqual(referenceWholeInput(input),normalized))throw fail('PILOT_WEB_CONTEXT_MISMATCH');
  if(running)return state('running');
  const before=inspect(read());
  if(before.status!=='ready')return before;
  running=true;
  try{
   const report=await runApprovedWholePilot(APPROVED_WHOLE_PILOT_RUN,{env:config,fetcher,ledger});
   requireOwner();
   return reportView(read(),{fresh:report,dispatchAttempted:true});
  }catch(error){
   // An exclusive claim won by another process is never an invitation to
   // re-dispatch. A process/read failure after claim remains recoverable.
   requireOwner();
   if(error?.code==='PILOT_RUN_ALREADY_CLAIMED'||error?.code==='PILOT_REPORT_WRITE_FAILED'){
    const recovered=inspect(read());
    return recovered.status==='ready'?state('unknown_outcome'):recovered;
   }
   throw error;
  }finally{running=false}
 }
 return Object.freeze({start,recover,requestId:expected.requestId});
}
