// Route readiness of the exact allocated itinerary, not venue availability.
// Called only with the server route service result in the current review.
const key=(dayId,transitionId)=>JSON.stringify([dayId,transitionId]);
const validStatus=new Set(['provider_estimate_reviewed','same_confirmed_place_id','same_confirmed_point']);
function legsByKey(review){
 const legs=new Map();
 for(const leg of review?.legs??[]){
  const k=key(leg.dayId,leg.transitionId);
  if(legs.has(k))return null;
  legs.set(k,leg);
 }
 return legs;
}
function fits(edge,leg){
 return !!leg&&validStatus.has(leg.status)&&leg.departure===edge.earliestDeparture&&leg.deadline===edge.arrivalDeadline&&Number.isSafeInteger(leg.arrival)&&leg.arrival>=leg.departure&&leg.arrival<=leg.deadline;
}
export function generationRouteReadiness(preview,review,now){
 const fresh=review?.status==='route_review_ready'&&review.canApprove===true&&Number.isFinite(now)&&Date.parse(review.expiresAt)>now;
 const byKey=fresh?legsByKey(review):null;
 const modelDays=preview?.model?.days??[],tripDays=preview?.trip?.days??[];
 const expected=modelDays.flatMap(day=>day.items.filter(i=>i.kind==='transition').map(e=>key(day.id,e.id)));
 const exact=byKey!==null&&byKey.size===expected.length&&expected.every(k=>byKey.has(k));
 const rows=[];
 for(const day of tripDays){
  const items=modelDays.find(d=>d.id===day.id)?.items??[];
  for(const a of day.activities){
   const item=items.find(i=>i.activityId===a.id&&['activity','booking'].includes(i.kind));
   const edges=item?items.filter(i=>i.kind==='transition'&&(i.fromItemId===item.id||i.toItemId===item.id)):[];
   const checked=exact&&!!item&&edges.length>0&&edges.every(e=>fits(e,byKey.get(key(day.id,e.id))));
   rows.push({dayId:day.id,activityId:a.id,protected:!!(a.fixed||a.bookingKey||a.completed),routeStatus:checked?'adjacent_routes_estimate_reviewed':'route_review_incomplete',availabilityConfirmed:false});
  }
 }
 return {tripId:preview?.trip?.id,revision:preview?.trip?.revision,scheduled:rows.length,routeReviewed:rows.filter(r=>r.routeStatus==='adjacent_routes_estimate_reviewed').length,activityReady:null,rows};
}
export function routeReadinessNote(audit){
 return 'تمت مراجعة تقديرات الانتقال المحيطة بـ '+audit.routeReviewed+' من '+audit.scheduled+' محطة في هذه النسخة. هذا ليس تحققًا من تشغيل الأنشطة أو إتاحتها أو نقطة الدخول الفعلية.';
}
