// Internal, explicit evaluation of already constructed replacement proposals.
// No automatic place selection, persistence, or change to the itinerary.
import {computeRoute} from './providers.mjs';
import {localInstant,transitTimeline} from './research-transport.mjs';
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
 if(!old||locked(old)||!candidate||candidate.completed||candidate.bookingKey||candidate.id===old.id||day.activities.some(a=>a.id===candidate.id))return null;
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
const conditional=(option,reason)=>({candidateId:option.candidateId,preferenceScore:option.preferenceScore??0,status:'conditional',reason,routeDeltaMinutes:null,arrivalMinutes:null,canApprove:false});
// Reuse the same timetable horizon and local-clock rules as route review.
const MIN=60000,DAY=1440*MIN;
function scheduledDeparture(day,minute,clock){
 try{
  const time=localInstant(day.date,minute,day.zone),ms=Date.parse(time),now=clock();
  return ms>now&&ms<=now+100*DAY?time:null;
 }catch{return null}
}
function routeMinutes(result,day,departureTime,departure){
 if(result?.status!=='provider_response'||result.source!=='Google Maps'||!int(result.durationMinutes))return null;
 if(day.mode!=='transit')return result.durationMinutes;
 const timeline=transitTimeline(result,departureTime,day);
 const elapsed=Math.ceil((timeline.arrivalMs-Date.parse(departureTime))/MIN);
 // Clock changes cannot be represented by subtracting local minutes.
 return int(elapsed)&&timeline.arrival-departure===elapsed?elapsed:null;
}
function routeReader({route,env,fetcher,requestLimit,clock}){
 const cache=new Map();let requests=0,searchLimited=false;
 async function read(from,to,day,departure){
  if(same(from,to))return {minutes:0,buffer:0};
  const mode=day.mode,departureTime=mode==='transit'?scheduledDeparture(day,departure,clock):null;
  if(mode==='transit'&&!departureTime)return null;
  const key=JSON.stringify([from,to,mode,departureTime]);
  if(!cache.has(key)){
   if(requests>=requestLimit){searchLimited=true;return null;}
   requests++;
   const input={...(from.point?{originPoint:from.point}:{originPlaceId:from.placeId}),...(to.point?{destinationPoint:to.point}:{destinationPlaceId:to.placeId}),mode,...(departureTime?{departureTime}:{})};
   const promise=Promise.resolve().then(()=>route(input,{env,fetcher})).then(r=>{
    const minutes=routeMinutes(r,day,departureTime,departure);
    if(minutes===null)return null;
    return {minutes,buffer:ROUTE_REVIEW_LIMITS.bufferMinutes};
   }).catch(()=>null);
   cache.set(key,promise);
  }
  return cache.get(key);
 }
 return {read,summary:()=>({routeRequests:requests,searchLimited})};
}
// The list owns one reader across its original and focused candidate passes.
export function createReplacementRouteSession({route=computeRoute,env=process.env,fetcher=fetch,clock=Date.now}={}){
 return routeReader({route,env,fetcher,requestLimit:GEO_BUDGET.routeRequests,clock});
}
// Audit the unchanged legs and the return to lodging as well as the inserted
// activity. Baseline may already conflict; its measured travel sum can still
// be compared, without presenting it as a feasible itinerary.
function dayStops(day){
 return [{id:'$start',label:day.startPlace,end:day.start,activity:false},...day.activities.map(a=>({id:a.id,label:a.place,start:a.start,end:a.start+a.duration,activity:true})),{id:'$end',label:day.endPlace,start:day.end,activity:false}];
}
function legDeparture(from,to,restMinutes){
 return from.end+(from.activity&&to.activity?restMinutes:0);
}
function incompleteDay(reason){return {status:'conditional',reason,travelMinutes:null};}
const unavailableReason=reader=>reader.summary().searchLimited?'ROUTE_SEARCH_LIMITED':'ROUTE_ESTIMATE_UNAVAILABLE';
function accumulateLeg(summary,leg,departure,to){
 const arrival=departure+leg.minutes+leg.buffer;
 summary.travelMinutes+=leg.minutes;summary.bufferMinutes+=leg.buffer;
 if(arrival>to.start){summary.fits=false;}
 if(to.activity){summary.waitingMinutes+=Math.max(0,to.start-arrival);}
}
async function dayRouteEstimate(day,selection,reader,restMinutes){
 const stops=dayStops(day),points=stops.map(s=>endpoint(s,selection));
 if(points.some(p=>!p))return incompleteDay('PLACE_SELECTION_REQUIRED');
 const summary={travelMinutes:0,bufferMinutes:0,waitingMinutes:0,fits:true};
 for(let i=1;i<stops.length;i++){
  const to=stops[i],departure=legDeparture(stops[i-1],to,restMinutes);
  const leg=await reader.read(points[i-1],points[i],day,departure);
  if(!leg)return incompleteDay(unavailableReason(reader));
  accumulateLeg(summary,leg,departure,to);
 }
 const {fits,...totals}=summary;
 return {status:fits?'day_route_estimate_fits':'day_route_conflict',reason:fits?null:'DAY_ROUTE_ARRIVAL_CONFLICT',...totals};
}
async function evaluate(trip,dayId,removed,option,records,selection,reader,restMinutes,retime){
 const target=replacementDay(trip,dayId,removed,option);
 if(!target)return conditional(option,'REPLACEMENT_PROPOSAL_MISMATCH');
 const {day,candidate}=target;
 if(!['walk','car','transit'].includes(day.mode))return conditional(option,'MODE_REQUIRES_TIMETABLE_REVIEW');
 const record=records.find(r=>r.id===candidate.id);
 if(!record||Boolean(candidate.fixed)!==(record.planningWindowBasis==='fixed_session')||!generationScheduleGate({days:[{...day,activities:[candidate]}]},[record]).canReviewRoute)return conditional(option,'VISIT_EVIDENCE_REQUIRED');
 const initial=await evaluateLocation(day,candidate,option,selection,reader,restMinutes);
 const row=await tryRetiming({trip,dayId,removed,day,candidate,option,initial,selection,reader,restMinutes,retime});
 if(hasPublishedPoint(day,selection)){
  if(row.status==='day_route_estimate_fits')return {...row,reason:'PUBLISHED_POINT_REVIEW_REQUIRED'};
  if(row.status==='day_route_conflict'||row.status==='local_route_conflict')return {...row,status:'conditional',reason:'PUBLISHED_POINT_ROUTE_CONFLICT'};
 }
 return row;
}
function repairStart(day,c,option,row){
 if(!Number.isInteger(option.earliest)||!Number.isInteger(option.latest))return null;
 const {after}=neighbors(day,c);
 const lo=Math.max(option.earliest,row.arrivalMinutes);
 let hi=option.latest-c.duration;
 if(day.mode!=='transit')hi=Math.min(hi,c.start+after.minute-row.nextArrivalMinutes);
 if(lo>hi)return null;
 const target=Math.min(hi,Math.max(lo,c.start));
 if(target!==c.start)return target;
 return day.mode==='transit'&&lo<c.start?lo:null;
}
async function tryRetiming({trip,dayId,removed,day,candidate,option,initial,selection,reader,restMinutes,retime}){
 if(!retime||initial.status!=='local_route_conflict')return initial;
 const start=repairStart(day,candidate,option,initial);
 if(start===null)return initial;
 const adjusted=retime(option,start);
 if(!adjusted)return initial;
 const next=replacementDay(trip,dayId,removed,adjusted);
 if(!next)return initial;
 const repaired=await evaluateLocation(next.day,next.candidate,adjusted,selection,reader,restMinutes);
 if(repaired.status==='day_route_estimate_fits')return {...repaired,proposedStart:adjusted.start};
 if(repaired.status==='conditional')return {...initial,status:'conditional',reason:repaired.reason};
 return initial;
}
async function evaluateLocation(day,c,option,selection,reader,restMinutes){
 const {before,after}=neighbors(day,c),a=endpoint(before,selection),b=endpoint(after,selection),p=endpoint({id:c.id,label:c.place},selection);
 if(!a||!b||!p)return conditional(option,'PLACE_SELECTION_REQUIRED');
 const departure=before.minute+(before.activity?restMinutes:0),nextDeparture=c.start+c.duration+(after.activity?restMinutes:0);
 const directDeparture=before.minute+(before.activity&&after.activity?restMinutes:0);
 const incoming=await reader.read(a,p,day,departure),outgoing=await reader.read(p,b,day,nextDeparture),direct=await reader.read(a,b,day,directDeparture);
 if(!incoming||!outgoing)return conditional(option,unavailableReason(reader));
 const arrival=departure+incoming.minutes+incoming.buffer;
 const nextArrival=nextDeparture+outgoing.minutes+outgoing.buffer;
 const fits=arrival<=c.start&&nextArrival<=after.minute;
 const delta=direct?incoming.minutes+outgoing.minutes-direct.minutes:null;
 const local={candidateId:c.id,routeDeltaMinutes:delta,arrivalMinutes:arrival,nextArrivalMinutes:nextArrival,waitingMinutes:Math.max(0,c.start-arrival),visitMinutes:c.duration,bufferMinutes:incoming.buffer+outgoing.buffer,directRouteMinutes:direct?.minutes??null,preferenceScore:option.preferenceScore??0,canApprove:false};
 if(!fits)return {...local,status:'local_route_conflict',reason:'ROUTE_ARRIVAL_CONFLICT',dayTravelDeltaMinutes:null};
 const full=await dayRouteEstimate(day,selection,reader,restMinutes);
 return {...local,status:full.status,reason:full.reason,dayTravelMinutes:full.travelMinutes,dayBufferMinutes:full.bufferMinutes??null,dayWaitingMinutes:full.waitingMinutes??null,dayTravelDeltaMinutes:null};
}
const rank={day_route_estimate_fits:0,conditional:1,local_route_conflict:2,day_route_conflict:2};
function candidatePlacements(options){
 const groups=new Map();
 for(const o of options){
  if(!groups.has(o.candidateId))groups.set(o.candidateId,[]);
  groups.get(o.candidateId).push(o);
 }
 return [...groups.values()];
}
async function comparePlacements(options,check){
 const groups=candidatePlacements(options),best=new Map();
 // First give every candidate a chance at its preferred slot; then try
 // the remaining gaps only for candidates whose first slot does not fit.
 for(let round=0;groups.some(g=>round<g.length);round++){
  for(const group of groups){
   const option=group[round];if(!option)continue;
   const previous=best.get(option.candidateId);
   if(previous?.status==='day_route_estimate_fits')continue;
   const row={...await check(option),baseStart:option.start??null};
   if(!previous||rank[row.status]<rank[previous.status])best.set(option.candidateId,row);
  }
 }
 return [...best.values()];
}
// Compare only blocked legs. Never silently change the chosen mode or
// assume that a car can be left or collected at another location.
function otherMode(mode){
 if(mode==='walk')return 'transit';
 if(mode==='transit')return 'walk';
 return null;
}
async function alternativeModeLeg(from,to,day,departure,deadline,reader){
 const original=await reader.read(from,to,day,departure);
 if(!original)return null;
 if(departure+original.minutes+original.buffer<=deadline)return {changed:false};
 const mode=otherMode(day.mode);
 if(!mode)return null;
 const alternative=await reader.read(from,to,{...day,mode},departure);
 return alternative&&departure+alternative.minutes+alternative.buffer<=deadline?{changed:true,mode}:null;
}
async function compareBlockedDay(day,selection,reader,restMinutes){
 const stops=dayStops(day),points=stops.map(s=>endpoint(s,selection));
 if(points.some(p=>!p))return null;
 let mode=null;
 for(let i=1;i<stops.length;i++){
  const to=stops[i],departure=legDeparture(stops[i-1],to,restMinutes);
  const result=await alternativeModeLeg(points[i-1],points[i],day,departure,to.start,reader);
  if(!result)return null;
  if(result.changed)mode=result.mode;
 }
 return mode;
}
const modeConflict=row=>['local_route_conflict','day_route_conflict'].includes(row.status)||row.reason==='PUBLISHED_POINT_ROUTE_CONFLICT';
function placementForModeComparison(row,options,retime){
 const initial=options.find(o=>o.candidateId===row.candidateId&&(o.start??null)===row.baseStart);
 if(!initial||row.proposedStart===undefined)return initial;
 return retime?.(initial,row.proposedStart);
}
async function compareConflictingModes(rows,options,trip,dayId,removed,selection,reader,restMinutes,retime){
 for(const row of rows){
  if(!modeConflict(row))continue;
  const option=placementForModeComparison(row,options,retime);
  if(!option)continue;
  const target=replacementDay(trip,dayId,removed,option);
  if(!target||!otherMode(target.day.mode))continue;
  const mode=await compareBlockedDay(target.day,selection,reader,restMinutes);
  if(mode)Object.assign(row,{status:'conditional',reason:mode==='transit'?'TRANSIT_ALTERNATIVE_REVIEW_REQUIRED':'WALK_ALTERNATIVE_REVIEW_REQUIRED',routeDeltaMinutes:null,dayTravelDeltaMinutes:null,dayTravelMinutes:null});
  else if(reader.summary().searchLimited)Object.assign(row,{status:'conditional',reason:'ROUTE_SEARCH_LIMITED'});
 }
}
export async function evaluateReplacementRoutes({trip,dayId,removedActivityId,options,records,selection},{route=computeRoute,env=process.env,fetcher=fetch,restMinutes=15,requestLimit=GEO_BUDGET.routeRequests,clock=Date.now,retime,compareModes=false,session}={}){
 if(!(selection instanceof Map)||!Array.isArray(options)||!Array.isArray(records)||!int(restMinutes)||!Number.isSafeInteger(requestLimit)||requestLimit<1||requestLimit>GEO_BUDGET.routeRequests)throw Error('INVALID_ALTERNATIVE_EVALUATION');
 const reader=session??routeReader({route,env,fetcher,requestLimit,clock});
 const rows=await comparePlacements(options,option=>evaluate(trip,dayId,removedActivityId,option,records,selection,reader,restMinutes,retime));
 if(compareModes)await compareConflictingModes(rows,options,trip,dayId,removedActivityId,selection,reader,restMinutes,retime);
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
 const prepared=replacementOptions(trip,activityId,records,preferences,{...planningOptions,includeAll:true,allPlacements:true});
 return evaluateReplacementRoutes({trip,dayId:prepared.dayId,removedActivityId:activityId,options:prepared.options,records,selection},{...services,restMinutes:Math.max(planningOptions.rest??15,preferences?.minGapMinutes??0)});
}
