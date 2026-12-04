// Non-persistent, bounded local search of itinerary order.
// All route measurements are provider estimates, reused only in this invocation.
import { previewGeoRoutes,validateSelections,GEO_BUDGET } from './research-geo.mjs';
import { computeRoute } from './providers.mjs';
export const OPTIMIZATION_BUDGET=Object.freeze({routeRequests:GEO_BUDGET.routeRequests,alternativeEvaluations:12,maxActivitiesPerDay:8,notFinancialCap:true});
const fail=code=>Object.assign(Error(code),{code});
const total=(items,field)=>items.reduce((n,x)=>n+(x[field]??0),0);
const feasible=d=>d?.status==='tentative_route_preview'&&d.issues.length===0&&Number.isInteger(d.returnArrival)&&d.activities.length>0&&d.activities.every(a=>Number.isInteger(a.proposedStart));
function metrics(d,original){
 if(!feasible(d))return null;
 const first=d.legs[0],firstVisit=d.activities[0];
 const slack=Math.max(0,firstVisit.proposedStart-first.arrival);
 const departure=first.departure+slack;
 const waits=d.activities.map((a,i)=>Math.max(0,a.proposedStart-d.legs[i].arrival));
 const originalStarts=new Map(original.activities.map(a=>[a.id,a.start]));
 return {travelMinutes:total(d.legs,'durationMinutes'),bufferMinutes:total(d.legs,'bufferMinutes'),distanceMeters:d.legs.every(l=>l.status==='same_selected_place'||Number.isInteger(l.distanceMeters))?total(d.legs,'distanceMeters'):null,waitingMinutes:waits.reduce((a,b)=>a+b,0),firstVisitWaitingMinutes:slack,proposedDeparture:departure,awayMinutes:d.returnArrival-departure,activityShiftMinutes:d.activities.reduce((n,a)=>n+Math.abs(a.proposedStart-originalStarts.get(a.id)),0)};
}
const score=m=>[m.travelMinutes+m.bufferMinutes,m.awayMinutes,m.activityShiftMinutes];
function better(a,b){if(!a)return false;if(!b)return true;const x=score(a),y=score(b);for(let i=0;i<x.length;i++){if(x[i]!==y[i])return x[i]<y[i];}return false;}
function delayedDeparture(d,m){
 if(!m)return d;
 const legs=d.legs.map((l,i)=>i===0?{...l,departure:m.proposedDeparture,arrival:l.arrival+m.firstVisitWaitingMinutes}:l);
 return {...d,legs,proposedDeparture:m.proposedDeparture,freedBeforeDepartureMinutes:m.firstVisitWaitingMinutes,waitingAfterDepartureMinutes:m.waitingMinutes-m.firstVisitWaitingMinutes};
}
function alternatives(day){
 if(day.activities.length>OPTIMIZATION_BUDGET.maxActivitiesPerDay||day.activities.length<2)return [];
 const variants=[];
 // Never cross a fixed, booked or completed activity; preserve the day,
 // membership and duration of every visit. Adjacent flexible swaps only.
 for(let i=0;i<day.activities.length-1;i++){
  const a=day.activities[i],b=day.activities[i+1];
  if(a.locked||b.locked)continue;
  const order=[...day.activities];[order[i],order[i+1]]=[order[i+1],order[i]];
  // Only a proposed alternative may move flexible activities earlier,
  // and only to their pre-existing earliest bound.
  variants.push({...day,activities:order.map(x=>x.locked?x:{...x,start:Math.max(day.start,x.earliest)})});
 }
 return variants;
}
export async function optimizeGeoRoutes(manifest,selection,{route=computeRoute,env=process.env,fetcher=fetch,bufferMinutes=5}={}){
 validateSelections(manifest,selection);
 const cache=new Map();let requests=0,evaluations=0,budgetHit=false;
 const sharedRoute=async(input,options)=>{
  const key=JSON.stringify([input.originPlaceId,input.destinationPlaceId,input.mode]);
  if(!cache.has(key)){
   if(requests>=OPTIMIZATION_BUDGET.routeRequests){budgetHit=true;throw fail('OPTIMIZATION_ROUTE_BUDGET_EXHAUSTED');}
   requests++;
   // Cache rejection as well as success, so no failed leg is retried.
   cache.set(key,Promise.resolve().then(()=>route(input,options)));
  }
  return cache.get(key);
 };
 const opts={route:sharedRoute,env,fetcher,bufferMinutes};
 const baseline=await previewGeoRoutes(manifest,selection,opts);
 // Baseline routes are evaluated for every day before any speculative route.
 const rows=manifest.days.map((day,i)=>({original:day,baseline:baseline.days[i],best:baseline.days[i],metrics:metrics(baseline.days[i],day),evaluated:0,variants:alternatives(day)}));
 for(let round=0;round<OPTIMIZATION_BUDGET.maxActivitiesPerDay;round++){
  for(const row of rows){
   if(evaluations>=OPTIMIZATION_BUDGET.alternativeEvaluations||budgetHit)break;
   const candidate=row.variants[round];
   if(!candidate||!['walk','car'].includes(candidate.mode))continue;
   // Missing identities cannot be cured by rearranging activities.
   if(baseline.missing.some(p=>[candidate.startSlot,candidate.endSlot,...candidate.activities.map(a=>a.slot)].includes(p.slot)))continue;
   evaluations++;row.evaluated++;
   const result=await previewGeoRoutes({...manifest,days:[candidate]},selection,opts);
   const day=result.days[0],m=metrics(day,row.original);
   if(better(m,row.metrics)){row.best=day;row.metrics=m;}
  }
  if(evaluations>=OPTIMIZATION_BUDGET.alternativeEvaluations||budgetHit)break;
 }
 const days=rows.map(row=>{
  const before=metrics(row.baseline,row.original),after=row.metrics;
  const proposed=delayedDeparture(row.best,after);
  const starts=new Map(row.original.activities.map(a=>[a.id,a.start]));
  const activities=proposed.activities.map(a=>({...a,originalStart:starts.get(a.id),shiftMinutes:a.proposedStart===null||a.proposedStart===undefined?null:a.proposedStart-starts.get(a.id)}));
  const changedOrder=JSON.stringify(activities.map(a=>a.id))!==JSON.stringify(row.original.activities.map(a=>a.id));
  return {...proposed,activities,originalOrder:row.original.activities.map(a=>a.id),proposedOrder:activities.map(a=>a.id),changedOrder,alternativesEvaluated:row.evaluated,comparison:{original:before,proposed:after,travelMinutesSaved:before&&after?before.travelMinutes-after.travelMinutes:null,bufferMinutesSaved:before&&after?before.bufferMinutes-after.bufferMinutes:null,waitingAtFirstVisitAvoided:after?.firstVisitWaitingMinutes??null},status:after?'tentative_optimized_preview':'blocked'};
 });
 return {status:'geographic_optimization_preview',source:'Google Maps',canApprove:false,budget:OPTIMIZATION_BUDGET,routeRequestsAttempted:requests,alternativesEvaluated:evaluations,searchLimited:budgetHit||evaluations>=OPTIMIZATION_BUDGET.alternativeEvaluations,bufferMinutes,missing:baseline.missing,days,summary:{daysFeasible:days.filter(d=>d.status!=='blocked').length,daysBlocked:days.filter(d=>d.status==='blocked').length,daysReordered:days.filter(d=>d.changedOrder).length,freedBeforeDepartureMinutes:total(days,'freedBeforeDepartureMinutes')},note:'اقتراح محدود للمشي والسيارة، لا ضمان لأفضل ترتيب عالمي. وقت الانتظار قبل أول زيارة يصبح وقتًا متاحًا قبل الانطلاق، لا نشاطًا جديدًا. لا تغيير للمسودة أو الحجوزات ولا تخزين لبيانات Google.'};
}
