// A trip response must belong to the requested trip before it can reach the device cache.
function matchesTrip(model, tripId, cached) {
  if (!tripId || model?.id !== tripId || !Number.isSafeInteger(model.revision) || model.revision < 0) return false;
  return cached?.id !== tripId || model.revision >= cached.revision;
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
