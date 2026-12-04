// Repair one blocked walking transition using its observed duration.
// No additional provider calls, no automatic movement of protected stops.
import {projectTrip} from './trip-model.mjs';
import {assess} from '../core/dist/engine.js';
const locked=a=>a.fixed||a.completed||a.bookingKey;
export function previewWalkingRepair(trip,review,selection,{reserveMinutes=30,restMinutes=15}={}){
 const blocked=review?.blockedLeg;
 if(review?.status!=='route_review_blocked'||blocked?.mode!=='walk'||review.issues?.[0]?.code!=='ROUTE_ARRIVAL_CONFLICT'||!Number.isInteger(blocked.durationMinutes)||!Number.isInteger(blocked.bufferMinutes))return null;
 const day=trip.days.find(d=>d.id===blocked.dayId),s=selection.days.find(d=>d.dayId===blocked.dayId);
 if(!day||day.activeResume||day.activities.some(a=>a.completed)||!s||s.legs.some(l=>l.mode!=='walk'))return null;
 const edges=projectTrip(trip).days.find(d=>d.id===day.id).items.filter(i=>i.kind==='transition'),idx=edges.findIndex(e=>e.id===blocked.transitionId);
 if(idx<0||edges.length!==day.activities.length+1)return null;
 const observed=new Map([...review.legs,blocked].filter(l=>l.dayId===day.id&&l.mode==='walk').map(l=>[l.transitionId,l]));
 const gaps=edges.map((e,i)=>{
  const planned=e.arrivalDeadline-e.earliestDeparture,rest=i>0&&i<edges.length-1?restMinutes:0,estimate=observed.get(e.id);
  // Preserve existing short gaps; unreviewed edges retain a planning reserve
  // where available. A measured edge needs provider estimate plus buffer.
  return Math.max(Math.min(planned,reserveMinutes+rest),estimate?estimate.durationMinutes+estimate.bufferMinutes+rest:0);
 });
 const a=day.activities,latest=Array(a.length),earliest=Array(a.length);
 for(let i=a.length-1;i>=0;i--){
  const x=a[i],upper=Math.min((x.latest??day.end)-x.duration,(i===a.length-1?day.end:latest[i+1])-gaps[i+1]-x.duration);
  latest[i]=locked(x)?x.start:upper;
  if(latest[i]>upper)return null;
 }
 for(let i=0;i<a.length;i++){
  const x=a[i],lower=Math.max(x.earliest??day.start,(i?earliest[i-1]+a[i-1].duration:day.start)+gaps[i]);
  earliest[i]=locked(x)?x.start:lower;
  if(earliest[i]<lower||earliest[i]>latest[i])return null;
 }
 const next=structuredClone(trip),d=next.days.find(d=>d.id===day.id),changes=[];
 for(let i=0;i<a.length;i++){
  const x=a[i],low=Math.max(earliest[i],(i?d.activities[i-1].start+a[i-1].duration:day.start)+gaps[i]);
  if(low>latest[i])return null;
  const start=locked(x)?x.start:Math.max(low,Math.min(x.start,latest[i]));
  if(start<low||start>latest[i])return null;
  d.activities[i].start=start;
  if(start!==x.start)changes.push({activityId:x.id,title:x.title,from:x.start,to:start,dayId:d.id});
 }
 if(!changes.length)return null;
 next.routes=[];
 const issues=assess(next).filter(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED');
 if(issues.length)return null;
 return {status:'route_repair_preview',proposal:{baseRevision:trip.revision,next,issues:[],affected:[day.id],requiresRouteReview:true},changes,dayId:day.id,transitionId:blocked.transitionId,requiredMinutes:gaps[idx],previousAllocatedMinutes:edges[idx].arrivalDeadline-edges[idx].earliestDeparture,routeRequests:0,canApprove:false,saved:false,routeReviewRequired:true,note:'اقتراح تعديل أوقات الزيارات المرنة وفق تقدير المشي المتاح. لم يُحفظ ولم يُتحقق من جميع الانتقالات الجديدة؛ يلزم قبول التعديل ثم إعادة مراجعة المسار.'};
}
