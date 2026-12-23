// Internal adapter for the single approved public case. The trusted local
// operator host must authenticate its dedicated account on EVERY call.
// Not an HTTP route, general provider transport, or permission to dispatch.
import {isDeepStrictEqual} from 'node:util';
import {expiredCalibrationReceipt,calibrationApproval,readSecondPilotApproval} from './reference-whole-pilot-approval.mjs';
import {calibrationRun,liveCalibration,ORIGINAL_RUN} from './reference-whole-pilot-selection.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {wholeReferencePilotCase} from './reference-whole-pilot-report.mjs';
import {runApprovedWholePilotFromWeb,wholePilotPreflight} from './reference-whole-pilot-runner.mjs';
import {replayWholeReferencePilot} from './reference-whole-pilot-replay.mjs';
import {reviewTransportOrder} from './reference-whole-journey-diagnostics.mjs';
import {wholePilotDirectory,readWholePilotArtifacts,matchesWholePilotBenchmark} from './reference-whole-pilot-artifacts.mjs';

export const WHOLE_PILOT_WEB_OWNER='whole-pilot-web-operator';
const fail=code=>Object.assign(new Error(code),{code});
const state=(requestId,status,dispatchAttempted=false)=>({requestId,status,
 dispatchAttempted,providerExecutionVerified:false,bookingExecuted:false});

function configReady(env,fetcher){
 const p=wholePilotPreflight(env),{configuration:c,plan}=p;
 if(liveCalibration(env))return Boolean(calibrationApproval(env,p,fetcher));
 if(p.approvedRunId!==ORIGINAL_RUN&&fetcher===globalThis.fetch&&!readSecondPilotApproval(env,p))return false;
 return c.explicitEnablement&&c.keyConfigured&&plan.model!==null&&Boolean(c.dailyLimit)&&
  c.absoluteReportDirectory&&c.explicitUsageDatabase;
}
// An authenticated replay may explain a rejected main segment. A visit or
// local leg can carry the same diagnostic, but cannot supply a flight time.
function conflictingTimes(projection){
 const flagged=projection.issues.filter(issue=>
  issue.code==='CALIBRATION_TRAVEL_WINDOW_CONFLICT'&&issue.dayId===null);
 if(!flagged.length)return [];
 const segments=projection.candidate?.travelSegments??[];
 const conflicts=[];
 for(const [role,kind,field] of [['outbound','arrival','arriveAt'],['return','departure','departAt']]){
  const matches=segments.filter(segment=>segment.role===role);
  if(matches.length!==1)continue;
  const [segment]=matches;
  if(!flagged.some(issue=>issue.subjectId===segment.id))continue;
  const time=segment[field];
  if(typeof time==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(time)&&Number.isFinite(Date.parse(time))){
   conflicts.push({kind,at:new Date(time).toISOString()});
  }
 }
 return conflicts;
}
// Only expose a bounded, inert calendar after strict replay. Never issue a
// draft identifier, links, raw model output or approval capability for review.
export function reviewCalendar(projection,report){
 const codes=[...projection.issues,...projection.pending].map(item=>item.code);
 const fixed=codes.some(code=>code==='PROTECTED_CONFLICT'||code==='PROTECTED_MISSING');
 const other=codes.includes('LEG_MISSING')?'missing_leg':'needs_review';
 const reason=fixed?'fixed_changed':other;
 const review=calendar(reason,report);
 const times=conflictingTimes(projection);
 if(times.length)review.travelTimeConflicts=times;
 if(projection.issues.some(item=>item.code==='WHOLE_TRANSPORT_ORDER_CONFLICT')){
  review.transportOrder=true;
  const details=reviewTransportOrder(report.claims,projection);
  for(const [i,day] of review.days.entries()){
   if(details[i]?.length)day.transportOrder=details[i];
  }
 }
 return review;
}
function calendar(reason,report){
 const days=report.claims.days.slice(0,/CAL-0[4-8]$/.test(report.caseId)?8:4).map(day=>({
  date:/^\d{4}-\d{2}-\d{2}$/.test(day.date)?day.date:'',
  visits:day.visits.slice(0,24).map(({title,start,durationMinutes})=>({
   title:title.replace(/[\p{Cc}\p{Cf}<>]/gu,'').slice(0,120),start,durationMinutes}))
 }));
 return {reason,days};
}
function interruptedReport(pair,{requestId,env,expectedTransport,dispatchAttempted}){
  const unknown=state(requestId,'unknown_outcome',dispatchAttempted);
  if(liveCalibration(env)){
   try{
    const report=JSON.parse(pair.reportText);
    if(report.runId===env.RIHLA_WHOLE_PILOT_RUN&&report.transport===expectedTransport&&
      report.status==='failed_or_unknown'&&['rihla_timeout','headers_timeout'].includes(report.transportDiagnostic?.outcome)){
     return {...unknown,review:{reason:'timeout',days:[]}};
    }
   }catch{return unknown}
  }
  return unknown;
 }
function reportView(pair,{requestId,env,expectedTransport,fresh=null,dispatchAttempted=false}){
 if(pair.claimText===null||pair.reportText===null)return state(requestId,'unknown_outcome',dispatchAttempted);
 let replay;
 try{replay=replayWholeReferencePilot(pair.claimText,pair.reportText,{env})}
 catch{
  return interruptedReport(pair,{requestId,env,expectedTransport,dispatchAttempted});
 }
 const source=fresh!==null&&isDeepStrictEqual(fresh,JSON.parse(pair.reportText))?'new_response':'recorded_report';
 const {projection,result,metrics,claimSha256,reportSha256,recordedTransport,recordedModel,reportedModel,recordedSearchObserved}=replay;
 const evidence={...state(requestId,result,dispatchAttempted),source,claimSha256,reportSha256,recordedTransport,
  recordedModel,reportedModel,recordedSearchObserved,independentReview:'pending'};
 // The claim/report names are shared to prevent a second dispatch, but
 // their contents must never seed the other transport's trip ledger.
 if(recordedTransport!==expectedTransport){
  return {...evidence,status:'review_needed',reason:'pilot_transport_mismatch'};
 }
 if(liveCalibration(env)&&result==='review_needed'){
  return {...evidence,review:reviewCalendar(projection,JSON.parse(pair.reportText))};
 }
 if(result==='conditional_draft'&&!matchesWholePilotBenchmark(metrics,env)){
  return {...evidence,status:'review_needed',reason:'pilot_context_review'};
 }
 // Internal handoff, not a client envelope. The host must publish/validate
 // the conditional draft through the owner-bound ledger before returning it.
 return {...evidence,projection};
}
// An expired receipt is never an approval. Capture only replayable data for
// this exact claim. The read-only host gets no start method or transport.
function matchesReceipt(item,receipt,preflight,transport){
 const {plan,requestFingerprint,approvedRunId}=preflight;
 const run=calibrationRun(approvedRunId);
 return (!run||run.number==='03'||item.requestId===run.requestId)&&item.runId===approvedRunId&&item.approvalRef===receipt.decisionRef&&
  item.transport===transport&&item.model===plan.model&&item.caseId===plan.caseId&&
  item.requestFingerprint===requestFingerprint&&isDeepStrictEqual(item.settings,plan.settings)&&
  isDeepStrictEqual(item.identity,plan.identity);
}
export function expiredCalibrationRecovery(env,preflight,fetcher){
 const receipt=expiredCalibrationReceipt(env,preflight,fetcher);
 if(!receipt)return null;
 try{
  const pair=readWholePilotArtifacts(env),claim=JSON.parse(pair.claimText),report=JSON.parse(pair.reportText);
  const expectedTransport=fetcher===globalThis.fetch?'configured_provider':'injected_test';
  if(claim.status!=='started'||claim.providerExecution!=='unknown'||
    ![claim,report].every(item=>matchesReceipt(item,receipt,preflight,expectedTransport)))return null;
  const {requestId}=wholeReferencePilotCase(env).input;
  const view=reportView(pair,{requestId,env,expectedTransport});
  if(view.status==='unknown_outcome'&&report.status!=='failed_or_unknown')return null;
  const review=view.status==='conditional_draft'?calendar('expired_approval',report):view.review;
  const status=view.status==='unknown_outcome'?'unknown_outcome':'unavailable';
  return {requestId,status,...(review?{review}:{})};
 }catch{return null}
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
