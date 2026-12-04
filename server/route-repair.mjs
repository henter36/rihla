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

// Fallback when moving times alone cannot accommodate a measured walking
// conflict. Try one adjacent flexible swap, never cross a protected stop.
// New legs are NOT measured; use planning reserves and require full review.
export function previewWalkingReorder(trip,review,selection,{reserveMinutes=30,restMinutes=15}={}){
 const blocked=review?.blockedLeg;
 if(review?.status!=='route_review_blocked'||blocked?.mode!=='walk'||review.issues?.[0]?.code!=='ROUTE_ARRIVAL_CONFLICT'||!Number.isInteger(blocked.durationMinutes)||!Number.isInteger(blocked.bufferMinutes))return null;
 const day=trip.days.find(d=>d.id===blocked.dayId),s=selection.days.find(d=>d.dayId===blocked.dayId);
 if(!day||day.activeResume||day.activities.some(a=>a.completed)||!s||s.legs.some(l=>l.mode!=='walk')||day.activities.length<2)return null;
 const model=projectTrip(trip).days.find(d=>d.id===day.id);
 const stops=model.items.filter(i=>i.kind==='activity'||i.kind==='booking');
 const edges=model.items.filter(i=>i.kind==='transition');
 const idx=edges.findIndex(e=>e.id===blocked.transitionId);
 if(idx<0||edges.length!==day.activities.length+1)return null;
 const keyById=new Map(s.stops.map(p=>[p.id,p.point?JSON.stringify(['point',p.point.latitude,p.point.longitude]):JSON.stringify(['id',p.placeId])]));
 const keyFor=(from,to)=>JSON.stringify([keyById.get(from),keyById.get(to)]);
 const badKey=keyFor(edges[idx].fromItemId,edges[idx].toItemId);
 const known=new Map();
 for(const l of [...review.legs,blocked]){
  if(l.dayId!==day.id||l.mode!=='walk'||!Number.isInteger(l.durationMinutes)||!Number.isInteger(l.bufferMinutes))continue;
  const e=edges.find(x=>x.id===l.transitionId);
  if(e)known.set(keyFor(e.fromItemId,e.toItemId),l.durationMinutes+l.bufferMinutes);
 }
 const original=day.activities,choices=[];
 for(let i=0;i<original.length-1;i++){
  const x=original[i],y=original[i+1];
  if(locked(x)||locked(y)||![x.earliest,x.latest,y.earliest,y.latest].every(Number.isInteger))continue;
  const order=original.slice(),ids=stops.map(a=>a.id);[order[i],order[i+1]]=[order[i+1],order[i]];[ids[i],ids[i+1]]=[ids[i+1],ids[i]];
  const sequence=['$start',...ids,'$end'];
  const keys=sequence.slice(1).map((to,j)=>keyFor(sequence[j],to));
  if(keys.includes(badKey))continue;
  const gaps=keys.map((k,j)=>{
   const rest=j>0&&j<keys.length-1?restMinutes:0;
   return (known.get(k)??reserveMinutes)+rest;
  });
  const latest=Array(order.length),earliest=Array(order.length);
  let ok=true;
  for(let j=order.length-1;j>=0;j--){
   const a=order[j],upper=Math.min((a.latest??day.end)-a.duration,(j===order.length-1?day.end:latest[j+1])-gaps[j+1]-a.duration);
   latest[j]=locked(a)?a.start:upper;if(latest[j]>upper){ok=false;break}
  }
  if(!ok)continue;
  for(let j=0;j<order.length;j++){
   const a=order[j],low=Math.max(a.earliest??day.start,(j?earliest[j-1]+order[j-1].duration:day.start)+gaps[j]);
   earliest[j]=locked(a)?a.start:low;if(earliest[j]<low||earliest[j]>latest[j]){ok=false;break}
  }
  if(!ok)continue;
  const next=structuredClone(trip),d=next.days.find(v=>v.id===day.id),changes=[];
  d.activities=[];
  for(let j=0;j<order.length;j++){
   const a=order[j],low=Math.max(earliest[j],(j?d.activities[j-1].start+d.activities[j-1].duration:day.start)+gaps[j]);
   const start=locked(a)?a.start:Math.max(low,Math.min(a.start,latest[j]));
   if(start<low||start>latest[j]){ok=false;break}
   d.activities.push({...a,start});
   if(start!==a.start)changes.push({activityId:a.id,title:a.title,from:a.start,to:start,dayId:d.id});
  }
  if(!ok||!changes.length)continue;
  next.routes=[];
  if(assess(next).some(v=>v.blocking&&v.code!=='ROUTE_UNVERIFIED'))continue;
  choices.push({next,changes,unknownLegs:keys.filter(k=>!known.has(k)).length,shift:changes.reduce((n,c)=>n+Math.abs(c.to-c.from),0),after:d.activities.map(a=>({activityId:a.id,title:a.title,start:a.start}))});
 }
 choices.sort((a,b)=>a.unknownLegs-b.unknownLegs||a.shift-b.shift);
 const best=choices[0];if(!best)return null;
 return {status:'route_repair_preview',kind:'station_reorder',proposal:{baseRevision:trip.revision,next:best.next,issues:[],affected:[day.id],requiresRouteReview:true},changes:best.changes,dayId:day.id,transitionId:blocked.transitionId,previousAllocatedMinutes:edges[idx].arrivalDeadline-edges[idx].earliestDeparture,requiredMinutes:blocked.durationMinutes+blocked.bufferMinutes,beforeOrder:original.map(a=>({activityId:a.id,title:a.title,start:a.start})),afterOrder:best.after,unreviewedLegs:best.unknownLegs,routeRequests:0,canApprove:false,saved:false,routeReviewRequired:true,note:'ترتيب بديل يحذف الانتقال المتعثر من التسلسل ويحافظ على الزيارات والمواعيد المحمية. الانتقالات الجديدة تقديرية وتحتاج مراجعة المسارات؛ لا ضمان لتقليل زمن التنقل.'};
}
