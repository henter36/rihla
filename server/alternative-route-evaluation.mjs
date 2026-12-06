// Internal, explicit evaluation of already constructed replacement proposals.
// No automatic place selection, persistence, or change to the itinerary.
import {computeRoute} from './providers.mjs';
import {waypoint} from './routing-point.mjs';
import {GEO_BUDGET} from './research-geo.mjs';
import {ROUTE_REVIEW_LIMITS} from './route-review.mjs';
import {generationScheduleGate} from './generation-schedule-gate.mjs';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const locked=a=>a.fixed||a.completed||a.bookingKey;
const int=x=>Number.isSafeInteger(x)&&x>=0&&x<=1440;
function replacementDay(trip,dayId,removed,option){
 const next=option?.proposal?.next,day=trip.days.find(d=>d.id===dayId);
 const n=next?.days?.find(d=>d.id===dayId);
 if(!day||!n||next.id!==trip.id||next.revision!==trip.revision||option.proposal.baseRevision!==trip.revision||!same(option.proposal.affected,[dayId]))return null;
 if(!same(trip.days.filter(d=>d.id!==dayId),next.days.filter(d=>d.id!==dayId)))return null;
 if(!same({...day,activities:[]},{...n,activities:[]}))return null;
 const old=day.activities.find(a=>a.id===removed),candidate=n.activities.find(a=>a.id===option.candidateId);
 if(!old||locked(old)||!candidate||locked(candidate)||candidate.id===old.id||day.activities.some(a=>a.id===candidate.id))return null;
 if(!same(day.activities.filter(a=>a.id!==removed),n.activities.filter(a=>a.id!==candidate.id)))return null;
 return {day:n,candidate};
}
function endpoint(station,selection){
 const s=selection.get(station.id);
 if(s?.confirmed!==true||s.label!==station.label||!waypoint(s.placeId,s.point))return null;
 return s.point?{point:s.point}:{placeId:s.placeId};
}
function neighbors(day,c){
 const i=day.activities.indexOf(c),prev=day.activities[i-1],next=day.activities[i+1];
 return {before:{id:prev?.id??'$start',label:prev?.place??day.startPlace,minute:prev?prev.start+prev.duration:day.start,activity:!!prev},after:{id:next?.id??'$end',label:next?.place??day.endPlace,minute:next?.start??day.end,activity:!!next}};
}
const conditional=(option,reason)=>({candidateId:option.candidateId,status:'conditional',reason,routeDeltaMinutes:null,arrivalMinutes:null,canApprove:false});
function routeReader({route,env,fetcher,requestLimit}){
 const cache=new Map();let requests=0,searchLimited=false;
 async function read(from,to,mode){
  if(same(from,to))return {minutes:0,buffer:0};
  const key=JSON.stringify([from,to,mode]);
  if(!cache.has(key)){
   if(requests>=requestLimit){searchLimited=true;return null;}
   requests++;
   const input={...(from.point?{originPoint:from.point}:{originPlaceId:from.placeId}),...(to.point?{destinationPoint:to.point}:{destinationPlaceId:to.placeId}),mode};
   const promise=Promise.resolve().then(()=>route(input,{env,fetcher})).then(r=>{
    if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes))return null;
    return {minutes:r.durationMinutes,buffer:ROUTE_REVIEW_LIMITS.bufferMinutes};
   }).catch(()=>null);
   cache.set(key,promise);
  }
  return cache.get(key);
 }
 return {read,summary:()=>({routeRequests:requests,searchLimited})};
}
async function evaluate(trip,dayId,removed,option,records,selection,reader,restMinutes){
 const target=replacementDay(trip,dayId,removed,option);
 if(!target)return conditional(option,'REPLACEMENT_PROPOSAL_MISMATCH');
 const {day,candidate:c}=target;
 if(!['walk','car'].includes(day.mode))return conditional(option,'MODE_REQUIRES_TIMETABLE_REVIEW');
 const record=records.find(r=>r.id===c.id);
 if(!record||!generationScheduleGate({days:[{...day,activities:[c]}]},[record]).canReviewRoute)return conditional(option,'VISIT_EVIDENCE_REQUIRED');
 const {before,after}=neighbors(day,c),a=endpoint(before,selection),b=endpoint(after,selection),p=endpoint({id:c.id,label:c.place},selection);
 if(!a||!b||!p)return conditional(option,'PLACE_SELECTION_REQUIRED');
 const incoming=await reader.read(a,p,day.mode),outgoing=await reader.read(p,b,day.mode),direct=await reader.read(a,b,day.mode);
 if(!incoming||!outgoing||!direct)return conditional(option,reader.summary().searchLimited?'ROUTE_SEARCH_LIMITED':'ROUTE_ESTIMATE_UNAVAILABLE');
 const arrival=before.minute+(before.activity?restMinutes:0)+incoming.minutes+incoming.buffer;
 const nextArrival=c.start+c.duration+(after.activity?restMinutes:0)+outgoing.minutes+outgoing.buffer;
 const fits=arrival<=c.start&&nextArrival<=after.minute;
 const delta=incoming.minutes+outgoing.minutes-direct.minutes;
 return {candidateId:c.id,status:fits?'local_route_estimate_fits':'local_route_conflict',reason:fits?null:'ROUTE_ARRIVAL_CONFLICT',routeDeltaMinutes:delta,arrivalMinutes:arrival,nextArrivalMinutes:nextArrival,waitingMinutes:Math.max(0,c.start-arrival),visitMinutes:c.duration,bufferMinutes:incoming.buffer+outgoing.buffer,directRouteMinutes:direct.minutes,preferenceScore:option.preferenceScore??0,canApprove:false};
}
const rank={local_route_estimate_fits:0,conditional:1,local_route_conflict:2};
export async function evaluateReplacementRoutes({trip,dayId,removedActivityId,options,records,selection},{route=computeRoute,env=process.env,fetcher=fetch,restMinutes=15,requestLimit=GEO_BUDGET.routeRequests}={}){
 if(!(selection instanceof Map)||!Array.isArray(options)||!Array.isArray(records)||!int(restMinutes)||!Number.isSafeInteger(requestLimit)||requestLimit<1||requestLimit>GEO_BUDGET.routeRequests)throw Error('INVALID_ALTERNATIVE_EVALUATION');
 const reader=routeReader({route,env,fetcher,requestLimit}),rows=[];
 for(const option of options)rows.push(await evaluate(trip,dayId,removedActivityId,option,records,selection,reader,restMinutes));
 rows.sort((a,b)=>rank[a.status]-rank[b.status]||(b.preferenceScore??0)-(a.preferenceScore??0)||(a.routeDeltaMinutes??Infinity)-(b.routeDeltaMinutes??Infinity)||a.candidateId.localeCompare(b.candidateId));
 return {status:'replacement_route_comparison',...reader.summary(),evaluated:rows.length,options:rows.slice(0,5),canApprove:false,note:'تقدير انتقالات موضع البديل فقط، لا تأكيد تشغيل أو حجز أو مراجعة كاملة لليوم.'};
}
