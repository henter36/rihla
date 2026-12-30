// A trip response must belong to the requested trip before it can reach the device cache.
const {wholePlan}=require('./whole-journey.cjs');

// The whole-trip snapshot is JSON. Object key order is irrelevant; the order of
// days, visits and alternatives inside arrays is part of the reviewed program.
function sameJson(a,b) {
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&sameJson(a[key],b[key]));
}
// A whole journey is a versioned snapshot: the same revision may not silently
// replace options or days. An older day-plan-only model has no journey to compare.
function matchesCached(model,cached,tripId) {
  if (cached?.id!==tripId) return true;
  if (model.revision<cached.revision) return false;
  return model.revision!==cached.revision || !cached.journey || sameJson(model.journey,cached.journey);
}
function matchesTrip(model, tripId, cached, wholeRevision, reviewedJourney, requireWhole=false) {
  if (!tripId || model?.id !== tripId || !Number.isSafeInteger(model.revision) || model.revision < 0) return false;
  if (!matchesCached(model,cached,tripId)) return false;
  if (wholeRevision!==undefined && model.revision<wholeRevision) return false;
  if (reviewedJourney && (model.revision!==wholeRevision||!sameJson(model.journey,reviewedJourney))) return false;
  const expected=requireWhole || wholeRevision!==undefined || (cached?.id===tripId && cached?.journey);
  if (!expected && !model.journey) return true;
  return model.kind==='private_reference_trip' && Boolean(wholePlan(model));
}

function applyRefresh({model,tripId,current,cached,persist,setProgram,refreshGaps}) {
  if (!matchesTrip(model,tripId,cached) || !current || current.tripId !== tripId) return false;
  if (current.model?.id !== tripId || !matchesTrip(model,tripId,current.model)) return false;
  persist({models:{[tripId]:model}});
  setProgram(previous=>{
    if (!previous || previous.tripId !== tripId || previous.model?.revision > model.revision) return previous;
    return {...previous,model,visit:null,gaps:null};
  });
  refreshGaps(tripId,model.revision);
  return true;
}

// After a lost approval response, read only. Never submit another approval or search.
function uncertainWholeSave(error) {
  return error?.unverifiedReceipt===true || error?.offline===true || error?.status===408 || error?.status>=500;
}
async function readSavedReference(api,requestId,draft,error) {
  if (!uncertainWholeSave(error)) return null;
  const trip=draft?.trip;
  if (!requestId || draft?.requestId!==requestId || !trip?.id || !Number.isSafeInteger(trip.revision)) return null;
  const status=await api.jobStatus(requestId);
  if (status?.status!=='saved' || status.requestId!==requestId || status.savedTripId!==trip.id) return null;
  const model=await api.savedModel(trip.id);
  return {model,trip,revision:trip.revision+1};
}

async function recoverDaySave(api,requestId,draft,error) {
  if (!draft?.referencePlan?.days?.length || draft.journey || draft.bookingExecuted!==false) return null;
  const receipt=await readSavedReference(api,requestId,draft,error);
  if (!receipt) return null;
  const {model,trip,revision}=receipt;
  if (!matchesTrip(model,trip.id) || model.kind!=='private_reference_trip' || model.revision!==revision || model.journey) return null;
  if (!sameJson(model.referencePlan,draft.referencePlan)) return null;
  // A revision argument to openProgram requires a whole journey.
  return {id:trip.id};
}

async function recoverWholeSave(api,requestId,draft,error) {
  const receipt=await readSavedReference(api,requestId,draft,error);
  if (!receipt) return null;
  const {model,trip,revision}=receipt;
  if (!matchesTrip(model,trip.id,null,revision,draft.journey) || model.revision!==revision || model.journey.bookingExecuted!==false) return null;
  return {id:trip.id,revision};
}

module.exports={sameJson,matchesTrip,applyRefresh,uncertainWholeSave,recoverWholeSave,recoverDaySave};
