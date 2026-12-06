// Trusted owner-scoped read model, no network or state mutations.
import {assessBookingFollowup} from './booking-followup-policy.mjs';
export function listBookingFollowups({ownerId,store,journal,clock=Date.now,policy={}}){
 const now=clock(),reviews=new Set(store.listBookingReplyReviews().map(r=>r.requestId));
 return store.listBookingRequests().map(request=>{
  let acceptedAt=null;
  if(request.status==='awaiting_reply'&&request.attemptId){
   try{acceptedAt=journal.acceptanceTime({ownerId,terms:request.terms,attemptId:request.attemptId})}catch{/* no fabricated receipt */}
  }
  const evaluation=assessBookingFollowup(request,{...policy,now,acceptedAt,replyObserved:store.hasBookingReplyMessage(request.id),reviewPending:reviews.has(request.id)});
  return {requestId:request.id,tripId:request.tripId,...evaluation};
 });
}
