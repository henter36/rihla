// Internal, explicit evaluation of already constructed replacement proposals.
// No automatic place selection, persistence, or change to the itinerary.
import {computeRoute} from './providers.mjs';
import {coordinates,waypoint} from './routing-point.mjs';
import {replacementOptions} from './activity-replacement.mjs';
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
 if(!s||s.label!==station.label)return null;
 if(s.basis==='published_point'||s.basis==='published_entrance'){
  const p=coordinates(s.point);
  return p&&!s.placeId?{point:p}:null;
 }
 if(s.confirmed!==true)return null;
 const p=coordinates(s.point),placeId=s.point!==undefined&&s.placeId===''?undefined:s.placeId;
 if(!waypoint(placeId,s.point))return null;
 return p?{point:p}:{placeId};
}
function neighbors(day,c){
 const i=day.activities.indexOf(c),prev=day.activities[i-1],next=day.activities[i+1];
 return {before:{id:prev?.id??'$start',label:prev?.place??day.startPlace,minute:prev?prev.start+prev.duration:day.start,activity:!!prev},after:{id:next?.id??'$end',label:next?.place??day.endPlace,minute:next?.start??day.end,activity:!!next}};
}
function hasPublishedPoint(day,selection){
 return day.activities.some(a=>['published_point','published_entrance'].includes(selection.get(a.id)?.basis));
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
// Audit the unchanged legs and the return to lodging as well as the inserted
// activity. Baseline may already conflict; its measured travel sum can still
// be compared, without presenting it as a feasible itinerary.
async function dayRouteEstimate(day,selection,reader,restMinutes){
 const stops=[{id:'$start',label:day.startPlace,end:day.start,activity:false},...day.activities.map(a=>({id:a.id,label:a.place,start:a.start,end:a.start+a.duration,activity:true})),{id:'$end',label:day.endPlace,start:day.end,activity:false}];
 const points=stops.map(s=>endpoint(s,selection));
 if(points.some(p=>!p))return {status:'conditional',reason:'PLACE_SELECTION_REQUIRED',travelMinutes:null};
 let travelMinutes=0,bufferMinutes=0,waitingMinutes=0,fits=true;
 for(let i=1;i<stops.length;i++){
  const from=stops[i-1],to=stops[i],leg=await reader.read(points[i-1],points[i],day.mode);
  if(!leg)return {status:'conditional',reason:reader.summary().searchLimited?'ROUTE_SEARCH_LIMITED':'ROUTE_ESTIMATE_UNAVAILABLE',travelMinutes:null};
  const rest=from.activity&&to.activity?restMinutes:0;
  const arrival=from.end+rest+leg.minutes+leg.buffer;
  travelMinutes+=leg.minutes;bufferMinutes+=leg.buffer;
  if(arrival>to.start)fits=false;
  if(to.activity)waitingMinutes+=Math.max(0,to.start-arrival);
 }
 return {status:fits?'day_route_estimate_fits':'day_route_conflict',reason:fits?null:'DAY_ROUTE_ARRIVAL_CONFLICT',travelMinutes,bufferMinutes,waitingMinutes};
}
async function evaluate(trip,dayId,removed,option,records,selection,reader,restMinutes){
 const target=replacementDay(trip,dayId,removed,option);
 if(!target)return conditional(option,'REPLACEMENT_PROPOSAL_MISMATCH');
 const {day,candidate}=target;
 if(!['walk','car'].includes(day.mode))return conditional(option,'MODE_REQUIRES_TIMETABLE_REVIEW');
 const record=records.find(r=>r.id===candidate.id);
 if(!record||!generationScheduleGate({days:[{...day,activities:[candidate]}]},[record]).canReviewRoute)return conditional(option,'VISIT_EVIDENCE_REQUIRED');
 const row=await evaluateLocation(day,candidate,option,selection,reader,restMinutes);
 if(hasPublishedPoint(day,selection)){
  if(row.status==='day_route_estimate_fits')return {...row,reason:'PUBLISHED_POINT_REVIEW_REQUIRED'};
  if(row.status==='day_route_conflict'||row.status==='local_route_conflict')return {...row,status:'conditional',reason:'PUBLISHED_POINT_ROUTE_CONFLICT'};
 }
 return row;
}
async function evaluateLocation(day,c,option,selection,reader,restMinutes){
 const {before,after}=neighbors(day,c),a=endpoint(before,selection),b=endpoint(after,selection),p=endpoint({id:c.id,label:c.place},selection);
 if(!a||!b||!p)return conditional(option,'PLACE_SELECTION_REQUIRED');
 const incoming=await reader.read(a,p,day.mode),outgoing=await reader.read(p,b,day.mode),direct=await reader.read(a,b,day.mode);
 if(!incoming||!outgoing||!direct)return conditional(option,reader.summary().searchLimited?'ROUTE_SEARCH_LIMITED':'ROUTE_ESTIMATE_UNAVAILABLE');
 const arrival=before.minute+(before.activity?restMinutes:0)+incoming.minutes+incoming.buffer;
 const nextArrival=c.start+c.duration+(after.activity?restMinutes:0)+outgoing.minutes+outgoing.buffer;
 const fits=arrival<=c.start&&nextArrival<=after.minute;
 const delta=incoming.minutes+outgoing.minutes-direct.minutes;
 const local={candidateId:c.id,routeDeltaMinutes:delta,arrivalMinutes:arrival,nextArrivalMinutes:nextArrival,waitingMinutes:Math.max(0,c.start-arrival),visitMinutes:c.duration,bufferMinutes:incoming.buffer+outgoing.buffer,directRouteMinutes:direct.minutes,preferenceScore:option.preferenceScore??0,canApprove:false};
 if(!fits)return {...local,status:'local_route_conflict',reason:'ROUTE_ARRIVAL_CONFLICT',dayTravelDeltaMinutes:null};
 const full=await dayRouteEstimate(day,selection,reader,restMinutes);
 return {...local,status:full.status,reason:full.reason,dayTravelMinutes:full.travelMinutes,dayBufferMinutes:full.bufferMinutes??null,dayWaitingMinutes:full.waitingMinutes??null,dayTravelDeltaMinutes:null};
}
const rank={day_route_estimate_fits:0,conditional:1,local_route_conflict:2,day_route_conflict:2};
export async function evaluateReplacementRoutes({trip,dayId,removedActivityId,options,records,selection},{route=computeRoute,env=process.env,fetcher=fetch,restMinutes=15,requestLimit=GEO_BUDGET.routeRequests}={}){
 if(!(selection instanceof Map)||!Array.isArray(options)||!Array.isArray(records)||!int(restMinutes)||!Number.isSafeInteger(requestLimit)||requestLimit<1||requestLimit>GEO_BUDGET.routeRequests)throw Error('INVALID_ALTERNATIVE_EVALUATION');
 const reader=routeReader({route,env,fetcher,requestLimit}),rows=[];
 for(const option of options)rows.push(await evaluate(trip,dayId,removedActivityId,option,records,selection,reader,restMinutes));
 const original=trip.days.find(d=>d.id===dayId);
 const baseline=rows.some(r=>r.status==='day_route_estimate_fits')?await dayRouteEstimate(original,selection,reader,restMinutes):null;
 for(const row of rows){
  if(row.dayTravelMinutes!=null&&baseline?.travelMinutes!=null)row.dayTravelDeltaMinutes=row.dayTravelMinutes-baseline.travelMinutes;
 }
 rows.sort((a,b)=>rank[a.status]-rank[b.status]||(b.preferenceScore??0)-(a.preferenceScore??0)||(a.dayTravelDeltaMinutes??Infinity)-(b.dayTravelDeltaMinutes??Infinity)||(a.routeDeltaMinutes??Infinity)-(b.routeDeltaMinutes??Infinity)||a.candidateId.localeCompare(b.candidateId));
 return {status:'replacement_route_comparison',...reader.summary(),evaluated:rows.length,options:rows.slice(0,5),canApprove:false,note:'مقارنة تقديرات انتقالات اليوم والعودة للمقر؛ فرق اليوم عن الأصل مستقل عن انحراف موضع الإدراج. لا تأكيد تشغيل أو حجز أو صلاحية نقطة الوصول؛ يلزم اعتماد المسار الحالي.'};
}

// Use the same candidate policy/proposal builder as the current edit flow.
// Candidate builder is shared with the HTTP list and the subsequent edit preview.
export function reviewReplacementCandidates({trip,activityId,records,preferences,selection,planningOptions={}},services={}){
 const prepared=replacementOptions(trip,activityId,records,preferences,{...planningOptions,includeAll:true});
 return evaluateReplacementRoutes({trip,dayId:prepared.dayId,removedActivityId:activityId,options:prepared.options,records,selection},{...services,restMinutes:Math.max(planningOptions.rest??15,preferences?.minGapMinutes??0)});
}
