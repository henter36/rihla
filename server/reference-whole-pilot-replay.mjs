// Read-only replay of the one approved whole-journey public case.
// The supplied files are claims, not proof of provider execution or evidence.
// No dispatch, booking, traveler store, or re-use of the paid authorization.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {selectWholePilot} from './reference-whole-pilot-selection.mjs';
import {wholeReferencePilotPlan,wholeReferencePilotReport} from './reference-whole-pilot-report.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_WHOLE_REPLAY_INVALID');
const hash=text=>createHash('sha256').update(text).digest('hex');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function parse(text){
 if(typeof text!=='string')throw invalid();
 try{
  const value=JSON.parse(text);
  if(object(value))return value;
 }catch{throw invalid()}
 throw invalid();
}
function expected(claim,env){
 if(typeof claim.model!=='string'||!claim.model.trim())throw invalid();
 return wholeReferencePilotPlan({...env,RIHLA_PLAN_MODEL:claim.model});
}
function matchingClaim(claim,plan,env){
 return claim.runId===selectWholePilot({...env,RIHLA_PLAN_MODEL:claim.model}).runId&&claim.caseId===plan.caseId&&claim.status==='started'&&
  claim.providerExecution==='unknown'&&['configured_provider','injected_test'].includes(claim.transport)&&
  isDeepStrictEqual(claim.identity,plan.identity)&&isDeepStrictEqual(claim.settings,plan.settings)&&
  claim.requestFingerprint===hash(JSON.stringify(plan.requestBody));
}
function matchingReport(report,claim,plan){
 return ['runId','caseId','model','requestFingerprint','transport'].every(key=>report[key]===claim[key])&&
  report.requestedModel===claim.model&&isDeepStrictEqual(report.identity,plan.identity)&&
  isDeepStrictEqual(report.expectedIdentity,plan.identity)&&isDeepStrictEqual(report.settings,plan.settings)&&
  report.status==='reported'&&report.providerExecution==='response_returned'&&
  report.bookingExecuted===false&&report.networkExecutedByReport===false&&report.independentReview==='pending';
}
function projectClaims(report,plan,env){
 if(!object(report.claims)||!['conditional_draft','review_needed','needs_input'].includes(report.result)){
  throw fail('REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE');
 }
 // Reconstruct only the strict schema reader's text envelope. No source
 // observations are manufactured; actual search metadata remains recorded.
 const response={identity:plan.identity,raw:{status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(report.claims)}]}]}};
 const projected=wholeReferencePilotReport(response,{env:{...env,RIHLA_PLAN_MODEL:plan.model}});
 if(projected.result==='unreadable')throw fail('REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH');
 return projected;
}
function compareProjection(projected,report){
 return {resultMatches:projected.result===report.result,
  projectionMatches:isDeepStrictEqual(projected.projected,report.projected),
  metricsMatch:isDeepStrictEqual(projected.metrics,report.metrics)};
}
function checkedArtifacts(claimText,reportText,env){
 const claim=parse(claimText),report=parse(reportText),plan=expected(claim,env);
 if(!matchingClaim(claim,plan,env))throw invalid();
 // An interrupted or unreadable pilot has no replayable plan; do not enable
 // recovery by resubmission or substitute a synthetic itinerary.
 if(report.status==='failed_or_unknown'&&report.runId===claim.runId)throw fail('REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE');
 if(!matchingReport(report,claim,plan))throw invalid();
 return {claim,report,plan};
}
function replayEvidence(claimText,reportText,claim,report,plan){
 return {caseId:plan.caseId,runId:claim.runId,identity:plan.identity,requestFingerprint:claim.requestFingerprint,
  claimSha256:hash(claimText),reportSha256:hash(reportText),recordedTransport:claim.transport,
  recordedModel:claim.model,reportedModel:typeof report.reportedModel==='string'?report.reportedModel:null,
  recordedSearchObserved:report.searchObserved===true,networkExecuted:false,
  providerExecutionVerified:false,independentReview:'pending',bookingExecuted:false};
}
export function replayWholeReferencePilot(claimText,reportText,{env={}}={}){
 const {claim,report,plan}=checkedArtifacts(claimText,reportText,env);
 const projected=projectClaims(report,plan,env);
 const comparison=compareProjection(projected,report);
 if(!Object.values(comparison).every(Boolean))throw fail('REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH');
 return {...replayEvidence(claimText,reportText,claim,report,plan),result:projected.result,
  projection:projected.projected,metrics:projected.metrics};
}

// Offline diagnostics only. A difference can be a changed validator OR
// modified files; neither the recorded nor the current projection authorizes
// recovery, save, or approval. Do not return any reconstructable itinerary.
export function auditWholeReferencePilot(claimText,reportText,{env={}}={}){
 const {claim,report,plan}=checkedArtifacts(claimText,reportText,env);
 const projected=projectClaims(report,plan,env);
 return {...replayEvidence(claimText,reportText,claim,report,plan),
  auditOnly:true,eligibleForSave:false,providerCalls:0,
  recordedResult:report.result,currentResult:projected.result,...compareProjection(projected,report),
  issues:projected.projected.issues??[],pending:projected.projected.pending??[]};
}
