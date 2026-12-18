// Internal adapter for the owner-scoped synthetic partial fixture. The host
// supplies the already normalized, authorized request and an injected response.
// No provider selection, network fallback, or production HTTP registration.
const fail=code=>Object.assign(new Error(code),{code});
function status(result){
 if(!result)return null;
 if(result.status==='draft_ready'){
  return {status:'draft_ready',draftTripId:result.trip.id,draftRevision:result.trip.revision,
   expiresAt:new Date(result.expiresAt).toISOString(),referencePlan:result.trip.referencePlan};
 }
 if(result.status==='saved'){return {status:'saved',savedTripId:result.trip.id}}
 return {status:'unknown_outcome'};
}
export function partialReferenceJourney({store,normalizeRequest,makeTripId,generate,assertLive}={}){
 if(!store||[normalizeRequest,makeTripId,generate,assertLive].some(fn=>typeof fn!=='function')){
  throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED');
 }
 async function start(raw){
  assertLive();
  const {requestId,request}=normalizeRequest(raw);
  if(requestId!==raw.requestId){throw fail('REFERENCE_FIXTURE_INPUT_INVALID')}
  const claim=store.claim(requestId,request);
  if(!claim.created){return status(store.recover(requestId))??{status:'unknown_outcome'}}
  const response=await generate(requestId,request);
  assertLive();
  const completed=store.complete(requestId,{tripId:makeTripId(),request,response});
  return status({status:'draft_ready',...completed});
 }
 function readPartial(query){assertLive();return store.readPartial(query)}
 return Object.freeze({start,recover:id=>status(store.recover(id)),
  saveDraft:(id,approval)=>store.saveDraft(id,approval),get:id=>store.readModel(id),
  ...(typeof store.readPartial==='function'?{readPartial}:{})});
}
