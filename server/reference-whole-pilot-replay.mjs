import {calibrationCase} from './reference-whole-calibration-cases.mjs';
// Read-only replay of the one approved whole-journey public case.
// The supplied files are claims, not proof of provider execution or evidence.
// No dispatch, booking, traveler store, or re-use of the paid authorization.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {CALIBRATION_RUN,SECOND_ID,SECOND_RUN,selectWholePilot} from './reference-whole-pilot-selection.mjs';
import {wholeReferencePilotPlan,wholeReferencePilotReport} from './reference-whole-pilot-report.mjs';
import {normalizeWholeReferenceEndpoints} from './reference-whole-endpoint-aliases.mjs';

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
 const selected=selectWholePilot({...env,RIHLA_PLAN_MODEL:claim.model});
 const newCase=calibrationCase(selected.runId);
 return (!newCase||claim.requestId===newCase.requestId)&&claim.runId===selected.runId&&claim.caseId===plan.caseId&&claim.status==='started'&&
  claim.providerExecution==='unknown'&&['configured_provider','injected_test'].includes(claim.transport)&&
  isDeepStrictEqual(claim.identity,plan.identity)&&isDeepStrictEqual(claim.settings,plan.settings)&&
  claim.requestFingerprint===hash(JSON.stringify(plan.requestBody));
}
function matchingReport(report,claim,plan){
 return ['runId','caseId','model','requestFingerprint','transport','approvalRef','requestId'].every(key=>report[key]===claim[key])&&
  report.requestedModel===claim.model&&isDeepStrictEqual(report.identity,plan.identity)&&
  isDeepStrictEqual(report.expectedIdentity,plan.identity)&&isDeepStrictEqual(report.settings,plan.settings)&&
  report.status==='reported'&&report.providerExecution==='response_returned'&&
  report.bookingExecuted===false&&report.networkExecutedByReport===false&&report.independentReview==='pending';
}
function projectClaims(report,plan,env,{linearReview=false,legacyDaily=false,legacyHotelChains=false,legacyCheckoutBinding=false,legacyIncompleteBoundaries=false,legacyCal07=false,legacyQualifiedBoundaries=false}={}){
 if(!object(report.claims)||!['conditional_draft','review_needed','needs_input'].includes(report.result)){
  throw fail('REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE');
 }
 // Reconstruct only the strict schema reader's text envelope. No source
 // observations are manufactured; actual search metadata remains recorded.
 const response={identity:plan.identity,raw:{status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(report.claims)}]}]}};
 const projected=wholeReferencePilotReport(response,{linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07,legacyQualifiedBoundaries,env:{...env,RIHLA_PLAN_MODEL:plan.model}});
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
 let projected=projectClaims(report,plan,env);
 let comparison=compareProjection(projected,report);
 // Reproduce an old recorded review exactly, never replace its result
 // with a newly acceptable draft during ordinary replay.
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyQualifiedBoundaries:true});
  comparison=compareProjection(projected,report);
 }
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyCal07:true});
  comparison=compareProjection(projected,report);
 }
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyIncompleteBoundaries:true});
  comparison=compareProjection(projected,report);
 }
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyCheckoutBinding:true});
  comparison=compareProjection(projected,report);
 }
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyHotelChains:true});
  comparison=compareProjection(projected,report);
 }
 if(report.result==='review_needed'&&!Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{legacyDaily:true});
  comparison=compareProjection(projected,report);
 }
 // Before the excursion fix, CAL-03 recorded a review-only result. The
 // historical reader must reproduce every field and can never issue a draft.
 if(claim.runId===CALIBRATION_RUN&&report.result==='review_needed'&&
    !Object.values(comparison).every(Boolean)){
  projected=projectClaims(report,plan,env,{linearReview:true,legacyDaily:true});
  comparison=compareProjection(projected,report);
 }
 if(!Object.values(comparison).every(Boolean))throw fail('REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH');
 return {...replayEvidence(claimText,reportText,claim,report,plan),result:projected.result,
  projection:projected.projected,metrics:projected.metrics};
}

// Compare current, shape-checked claims with the current projection, not
// with a possibly stale stored view. Endpoints are normalized just as in
// projection; count occurrences instead of collapsing duplicate leg IDs.
const legKey=leg=>JSON.stringify([leg.id,leg.fromId,leg.toId]);
function legCounts(legs){
 const counts=new Map();
 for(const leg of legs){
  const key=legKey(leg);
  counts.set(key,(counts.get(key)??0)+1);
 }
 return counts;
}
function consumeLeg(counts,leg){
 const key=legKey(leg),count=counts.get(key)??0;
 if(!count)return false;
 counts.set(key,count-1);
 return true;
}
function legDiagnostic(code){
 return code.startsWith('LEG_')&&code!=='LEG_MISSING'||
  code.startsWith('WHOLE_DAILY_TRANSPORT_')||code==='WHOLE_TRANSPORT_ID_REUSED';
}
function exclusionReason(leg,retained,events){
 if(retained)return null;
 return events.has(leg.fromId)||events.has(leg.toId)?'UNVERIFIED_EVENT_ENDPOINT':'UNEXPLAINED_PROJECTION_DIFFERENCE';
}
function legAuditRow(leg,index,retained,events,diagnostics){
 // Current diagnostics refer to IDs, so duplicate IDs share their codes.
 return {legId:leg.id,claimIndex:index,retained,exclusion:exclusionReason(leg,retained,events),
  diagnostics:[...new Set(diagnostics.filter(item=>item.subjectId===leg.id).map(item=>item.code))]};
}
function dayLegAudit(day,projectedDay,issues){
 const legs=projectedDay?.id===day.id?projectedDay.legs:[],counts=legCounts(legs);
 const events=new Set(day.visits.filter(visit=>visit.kind==='event').map(visit=>visit.id));
 const diagnostics=issues.filter(item=>item.dayId===day.id&&legDiagnostic(item.code));
 const rows=day.legs.map((leg,index)=>legAuditRow(leg,index,consumeLeg(counts,leg),events,diagnostics));
 return {dayId:day.id,claimed:rows.length,projected:legs.length,
  excluded:rows.filter(row=>!row.retained).length,
  unmatchedProjected:[...counts.values()].reduce((sum,count)=>sum+count,0),
  legs:rows};
}
function auditDailyLegs(claims,projection){
 const journey=projection.journey??projection.candidate;
 if(!journey)return [];
 const {plan}=normalizeWholeReferenceEndpoints(claims);
 const issues=[...(projection.issues??[]),...(projection.pending??[])];
 return plan.days.map((day,index)=>dayLegAudit(day,journey.referencePlan.days[index],issues));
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
  issues:projected.projected.issues??[],pending:projected.projected.pending??[],
  dailyLegAudit:auditDailyLegs(report.claims,projected.projected)};
}

// Explicit review-only handoff. Unlike strict replay, a historical projection
// mismatch can be inspected, but can NEVER yield a draft or a save receipt.
// The supplied hashes are independently pinned by the trusted operator.
export function projectWholeReferenceReviewOnly(claimText,reportText,{env={},claimSha256,reportSha256,expectedTransport}={}){
 if(typeof claimText!=='string'||typeof reportText!=='string'||
  hash(claimText)!==claimSha256||hash(reportText)!==reportSha256){throw fail('PILOT_REVIEW_ARTIFACT_MISMATCH')}
 const {claim,report,plan}=checkedArtifacts(claimText,reportText,env);
 if(claim.runId!==SECOND_RUN||claim.transport!==expectedTransport||report.result!=='review_needed'){
  throw fail('PILOT_REVIEW_CONTEXT_REQUIRED');
 }
 const projected=projectClaims(report,plan,env);
 const view=projected.projected,candidate=view.candidate??view.journey;
 if(!candidate){throw fail('REFERENCE_WHOLE_REPLAY_NOT_AVAILABLE')}
 return {...replayEvidence(claimText,reportText,claim,report,plan),requestId:SECOND_ID,
  kind:'whole_pilot_review_only',eligibleForSave:false,providerCalls:0,
  recordedResult:report.result,currentResult:projected.result,...compareProjection(projected,report),
  candidate,issues:view.issues??[],pending:view.pending??[],
  dailyLegAudit:auditDailyLegs(report.claims,view)};
}

// The owner explicitly authorized local CAL-04 re-projection, not a new
// provider attempt. Independent pins and an EXACT historical projection
// establish the scope; never promote an unrelated or substituted report.
function projectConsumedCalibrationRepair(claimText,reportText,{env,claimSha256,reportSha256}={},runId,approval,historicalOptions){
 if(typeof claimText!=='string'||typeof reportText!=='string'||hash(claimText)!==claimSha256||
  hash(reportText)!==reportSha256)throw fail('PILOT_REVIEW_ARTIFACT_MISMATCH');
 const {claim,report,plan}=checkedArtifacts(claimText,reportText,env);
 if(claim.runId!==runId||report.result!=='review_needed'||claim.transport!=='configured_provider'||
  typeof claim.approvalRef!=='string'||!approval.test(claim.approvalRef)){
  throw fail('PILOT_REVIEW_CONTEXT_REQUIRED');
 }
 const historical=projectClaims(report,plan,env,historicalOptions);
 if(!Object.values(compareProjection(historical,report)).every(Boolean))throw fail('REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH');
 const current=projectClaims(report,plan,env);
 return {...replayEvidence(claimText,reportText,claim,report,plan),
  recordedResult:report.result,result:current.result,projection:current.projected,metrics:current.metrics,providerCalls:0};
}

export function projectCal04Repair(claimText,reportText,options){
 return projectConsumedCalibrationRepair(claimText,reportText,options,'MAD-SEV-CAL-04-20270122',/^CAL04_Sentinel_[a-f0-9]{32}$/,{legacyDaily:true});
}
export function projectCal05Repair(claimText,reportText,options){
 return projectConsumedCalibrationRepair(claimText,reportText,options,'CPT-CAL-05-20270215',/^CAL05_Sentinel_[a-f0-9]{32}$/,{legacyHotelChains:true});
}

export function projectCal06Repair(claimText,reportText,options){
 return projectConsumedCalibrationRepair(claimText,reportText,options,'PAR-CAL-06-20270202',/^CAL06_Sentinel_[a-f0-9]{32}$/,{legacyCheckoutBinding:true});
}

export function projectCal07Repair(claimText,reportText,options){
 return projectConsumedCalibrationRepair(claimText,reportText,options,'TYO-CAL-07-20270318',/^CAL07_Sentinel_[a-f0-9]{32}$/,{legacyIncompleteBoundaries:true,legacyCal07:true});
}

export function projectCal08Repair(claimText,reportText,options){
 return projectConsumedCalibrationRepair(claimText,reportText,options,'IST-CAL-08-20270205',/^CAL08_Sentinel_[a-f0-9]{32}$/,{legacyQualifiedBoundaries:true});
}
