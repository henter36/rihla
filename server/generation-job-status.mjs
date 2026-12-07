// Owner-scoped internal status projection. No research, dispatch or retries.
// started/blocked in the legacy ledger do not establish whether an external
// provider completed its work. Active/known-blocked states need durable proof.
export function readGenerationStatus(store,requestId){
 const job=store.readGenerationJob(requestId);
 if(!job)return null;
 const state=status=>({requestId,status});
 if(job.status==='started'&&store.isGenerationQueued?.(requestId))return state('queued');
 if(job.status==='started'||job.status==='blocked')return state('unknown_outcome');
 if(job.status==='saved'){
  const trip=job.savedTripId?store.get(job.savedTripId):null;
  return trip&&trip.id===job.savedTripId?{...state('saved'),savedTripId:trip.id}:state('unavailable');
 }
 if(job.status==='draft_ready'){
  const stored=store.readGenerationDraft(requestId);
  if(!stored)return state('unavailable');
  const {job:current,snapshot}=stored;
  if(current.requestId!==requestId||current.status!=='draft_ready'||snapshot.trip.id!==current.draftTripId||snapshot.trip.revision!==current.draftRevision)return state('unavailable');
  return {...state('draft_ready'),draftTripId:current.draftTripId,draftRevision:current.draftRevision,expiresAt:new Date(current.expiresAt).toISOString()};
 }
 return state('unavailable');
}
