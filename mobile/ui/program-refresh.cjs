// A trip response must belong to the requested trip before it can reach the device cache.
const {wholePlan}=require('./whole-journey.cjs');

function matchesTrip(model, tripId, cached, wholeRevision) {
  if (!tripId || model?.id !== tripId || !Number.isSafeInteger(model.revision) || model.revision < 0) return false;
  if (cached?.id===tripId && model.revision<cached.revision) return false;
  if (wholeRevision!==undefined && model.revision<wholeRevision) return false;
  const expected=wholeRevision!==undefined || (cached?.id===tripId && cached.journey);
  if (!expected && !model.journey) return true;
  return model.kind==='private_reference_trip' && Boolean(wholePlan(model));
}

function applyRefresh({model,tripId,current,cached,persist,setProgram,refreshGaps}) {
  if (!matchesTrip(model,tripId,cached) || !current || current.tripId !== tripId) return false;
  if (current.model?.id !== tripId || model.revision < current.model.revision) return false;
  persist({models:{[tripId]:model}});
  setProgram(previous=>{
    if (!previous || previous.tripId !== tripId || previous.model?.revision > model.revision) return previous;
    return {...previous,model,visit:null,gaps:null};
  });
  refreshGaps(tripId,model.revision);
  return true;
}

module.exports={matchesTrip,applyRefresh};
