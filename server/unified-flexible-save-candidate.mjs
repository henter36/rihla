// #598: build the first saved flexible snapshot in isolation. The caller
// MUST supply shape-validated values from its own trusted, authorized
// snapshot of the request and result. No authorization, SQL, HTTP or provider
// dispatch here; this candidate is not wired to the owned store.
import {inspectUnifiedRequest,inspectUnifiedFlexibleOutcome,inspectUnifiedSuggestedPlan} from './unified-trip-diagnostics.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const revision=value=>Number.isSafeInteger(value)&&value>=1;

function checkFirstSave(request,outcome,save,tripId){
 if(!uuid(tripId)||!uuid(outcome.draftId)||!uuid(request.requestId)||tripId===outcome.draftId||
  !revision(outcome.revision)||request.tripId!==null||request.baseRevision!==null||
  outcome.tripId!==null||save.tripId!==null||save.baseRevision!==null){
  throw fail('UNIFIED_FLEXIBLE_SAVE_IDENTITY_MISMATCH');
 }
 if(outcome.requestId!==request.requestId||save.requestId!==request.requestId||
  save.draftId!==outcome.draftId||save.resultRevision!==outcome.revision||
  (request.draftId!==null&&request.draftId!==outcome.draftId)){
  throw fail('UNIFIED_FLEXIBLE_SAVE_STALE');
 }
}

export function prepareFirstFlexibleTrip({request,outcome,save,tripId}){
 if(outcome.kind!=='flexible'||outcome.readiness!=='conditional'||outcome.bookingExecuted!==false||
  (request.timing.startDate!==null&&request.timing.endDate!==null)){
  throw fail('UNIFIED_FLEXIBLE_SAVE_KIND_MISMATCH');
 }
 checkFirstSave(request,outcome,save,tripId);
 if(inspectUnifiedRequest(request).length||inspectUnifiedFlexibleOutcome(outcome).length||
  inspectUnifiedSuggestedPlan(outcome.plan,request).length){
  throw fail('UNIFIED_FLEXIBLE_SAVE_REVIEW_REQUIRED');
 }
 // A saved trip has its own revision, distinct from the generation revision.
 // Copy only the approved snapshot fields; never store authorizationRef.
 return structuredClone({kind:'flexible',id:tripId,draftId:outcome.draftId,requestId:request.requestId,
  revision:1,context:request.context,timing:request.timing,sources:outcome.sources,
  uncertainties:outcome.uncertainties,bookingExecuted:false,readiness:'conditional',plan:outcome.plan});
}
