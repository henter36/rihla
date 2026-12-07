// Estimate routes using already selected place IDs and attributed published
// points. Published points are not traveler confirmations or verified entrances.
import {coordinates,waypoint} from './routing-point.mjs';
import {retimeReplacement} from './activity-replacement.mjs';
import {geographicPoints} from './research-geography.mjs';
import {evaluateReplacementRoutes} from './alternative-route-evaluation.mjs';
import {ROUTE_REVIEW_LIMITS} from './route-review.mjs';
const validId=id=>typeof id==='string'&&!!waypoint(id,undefined);
// Called only after route-review has validated the selection. Never retain
// provider legs, user-selected coordinates or raw search results.
export function captureReplacementPlaces(preview,selection,now,review){
 const days=new Map();
 for(const day of preview.model.days){
  const selected=selection.days.find(s=>s.dayId===day.id),ids=new Map();
  if(!selected)continue;
  const stations=[{id:'$start',activityId:'$start',place:day.startPlace},...day.items.filter(i=>i.activityId&&['activity','booking'].includes(i.kind)),{id:'$end',activityId:'$end',place:day.endPlace}];
  for(const station of stations){
   const s=selected.stops.find(x=>x.id===station.id&&x.label===station.place);
   if(s?.confirmed===true&&validId(s.placeId)&&s.point===undefined)ids.set(station.activityId,{label:station.place,placeId:s.placeId,confirmed:true});
  }
  days.set(day.id,ids);
 }
 const expiresAt=Math.min(now+ROUTE_REVIEW_LIMITS.ttlMinutes*60000,review.status==='route_review_ready'?Date.parse(review.expiresAt):Infinity);
 return {revision:preview.trip.revision,expiresAt,days};
}
export function replacementSelection(preview,dayId,records,context,now){
 const selection=new Map(context?.revision===preview.trip.revision&&context.expiresAt>now?context.days.get(dayId):undefined);
 const points=geographicPoints(records);
 for(const c of records){
  if(selection.has(c.id))continue;
  const entrance=c.planningWindowBasis==='daylight_estimate'?coordinates(c.planningEntrance):null,point=entrance??points.get(c.id);
  if(point)selection.set(c.id,{label:c.place,point,basis:entrance?'published_entrance':'published_point'});
 }
 return selection;
}
const routeCheck=r=>({status:r.status,reason:r.reason??null,routeDeltaMinutes:r.routeDeltaMinutes??null,dayTravelDeltaMinutes:r.dayTravelDeltaMinutes??null});
export async function replacementRouteList(preview,prepared,records,preferences,context,{now,route,env,fetcher,rest,session}){
 const selection=replacementSelection(preview,prepared.dayId,records,context,now);
 const firstByCandidate=new Map();
 for(const o of prepared.options){if(!firstByCandidate.has(o.candidateId))firstByCandidate.set(o.candidateId,o);}
 const comparison=route||env.GOOGLE_MAPS_API_KEY?await evaluateReplacementRoutes({trip:preview.trip,dayId:prepared.dayId,removedActivityId:prepared.replaced.activityId,options:prepared.options,records,selection},{route,env,fetcher,clock:()=>now,session,compareModes:true,retime:(option,start)=>retimeReplacement(option,start,records,preferences,prepared.replaced.start),restMinutes:Math.max(rest,preferences?.minGapMinutes??0)}):{routeRequests:0,searchLimited:false,options:[...firstByCandidate.values()].slice(0,5).map(o=>({candidateId:o.candidateId,baseStart:o.start,status:'conditional',reason:'ROUTE_PROVIDER_NOT_CONFIGURED'}))};
 const cards=comparison.options.map(row=>{
  const option=prepared.options.find(o=>o.candidateId===row.candidateId&&o.start===row.baseStart)??firstByCandidate.get(row.candidateId),adjusted=row.proposedStart===undefined?option:retimeReplacement(option,row.proposedStart,records,preferences,prepared.replaced.start);
  const {proposal,...card}=adjusted??option;
  if(!adjusted)return {...card,routeCheck:routeCheck({status:'conditional',reason:'REPLACEMENT_PROPOSAL_MISMATCH'})};
  return {...card,routeCheck:routeCheck(row)};
 });
 return {...prepared,status:'replacement_options',baseRevision:preview.trip.revision,routeRequests:comparison.routeRequests,searchLimited:comparison.searchLimited,options:cards,note:'بدائل مقترحة؛ راجع المسار قبل اعتماد أي تعديل.'};
}
export function reviewedConflict(checks,activityId,candidateId,revision,now){
 const row=checks?.get(activityId);
 return row?.revision===revision&&row.expiresAt>now&&row.conflicts.has(candidateId);
}
