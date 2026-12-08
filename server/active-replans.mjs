// Active-day replan for a saved trip. Only the remaining day is routed.
// The server issues a short-lived, single-use approval reference.
import {randomUUID,createHash} from 'node:crypto';
import {validateCoreTrip,projectTrip} from './trip-model.mjs';
import {localInstant,transitTimeline} from './research-transport.mjs';
import {coordinates} from './routing-point.mjs';
import {computeRoute} from './providers.mjs';
import {ROUTE_REVIEW_LIMITS} from './route-review.mjs';
const MIN=60000;
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const int=(n,a,b)=>Number.isSafeInteger(n)&&n>=a&&n<=b;
const str=(x,n=500)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const locked=a=>!!(a.fixed||a.completed||a.bookingKey);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const code=e=>typeof e?.code==='string'&&/^[A-Z_]{1,70}$/.test(e.code)?e.code:'ACTIVE_ROUTE_FAILED';
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
export const ACTIVE_LIMITS=Object.freeze({maxActivities:23,routeRequests:24,bufferMinutes:ROUTE_REVIEW_LIMITS.bufferMinutes,freshnessMinutes:10,ttlMinutes:10,maxReviews:50,maxConcurrent:4,notFinancialCap:true});
function point(x){
 if(!only(x,['placeId','point','confirmed'])||x.confirmed!==true)throw fail('ACTIVE_POINT_REQUIRED',400);
 const p=coordinates(x.point);
 if(x.point!==undefined){if(!p||x.placeId!==undefined)throw fail('ACTIVE_POINT_REQUIRED',400);return {point:p,key:JSON.stringify(['point',p.latitude,p.longitude])}}
 if(typeof x.placeId!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(x.placeId))throw fail('ACTIVE_POINT_REQUIRED',400);
 return {placeId:x.placeId,key:JSON.stringify(['placeId',x.placeId])};
}
function clockParts(ms,zone){
 const f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const p=Object.fromEntries(f.formatToParts(new Date(ms)).map(x=>[x.type,x.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
function prepare(trip,raw,now){
 validateCoreTrip(trip);
 if(!only(raw,['baseRevision','dayId','capturedAt','readyAt','current','completedIds','skipIds','order','stops'])||raw.baseRevision!==trip.revision)throw fail('ACTIVE_REVISION_OR_INPUT_INVALID');
 const day=trip.days.find(d=>d.id===raw.dayId);
 if(!day||day.activities.length>ACTIVE_LIMITS.maxActivities||day.end>1439||!['walk','transit'].includes(day.mode))throw fail('ACTIVE_DAY_INVALID',400);
 if(typeof raw.capturedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(raw.capturedAt))throw fail('ACTIVE_CAPTURE_INVALID',400);
 const captured=Date.parse(raw.capturedAt),local=clockParts(now,day.zone);
 if(!Number.isFinite(captured)||new Date(captured).toISOString().slice(0,19)!==raw.capturedAt.slice(0,19)||captured>now||now-captured>ACTIVE_LIMITS.freshnessMinutes*MIN||local.date!==day.date||clockParts(captured,day.zone).date!==day.date||local.minute<day.start)throw fail('ACTIVE_STATE_STALE_OR_NOT_STARTED');
 const at=m=>Date.parse(localInstant(day.date,m,day.zone));
 if(!int(raw.readyAt,day.start,day.end-1)||at(raw.readyAt)<=now||at(day.end)-at(raw.readyAt)!==(day.end-raw.readyAt)*MIN)throw fail('ACTIVE_READY_TIME_INVALID',400);
 let cursor=day.start;
 for(const a of day.activities){if(a.start<cursor||a.start+a.duration>day.end||a.start<(a.earliest??day.start)||a.start+a.duration>(a.latest??day.end))throw fail('ACTIVE_ORIGINAL_SCHEDULE_CONFLICT');cursor=a.start+a.duration}
 const completed=raw.completedIds,skip=raw.skipIds??[];
 if(!Array.isArray(completed)||completed.length>day.activities.length||!Array.isArray(skip)||skip.length>day.activities.length||new Set(skip).size!==skip.length)throw fail('ACTIVE_HISTORY_INVALID',400);
 const history=day.activities.slice(0,completed.length);
 if(history.some((a,i)=>a.id!==completed[i]||a.start+a.duration>local.minute)||day.activities.slice(completed.length).some(a=>a.completed))throw fail('ACTIVE_HISTORY_INVALID',400);
 const remaining=day.activities.slice(completed.length);
 for(const id of skip){const a=remaining.find(x=>x.id===id);if(!a||locked(a))throw fail('ACTIVE_PROTECTED_SKIP')}
 const pending=remaining.filter(a=>!skip.includes(a.id));
 const order=raw.order??pending.map(a=>a.id);
 if(!Array.isArray(order)||order.length!==pending.length||new Set(order).size!==order.length||order.some(id=>!pending.some(a=>a.id===id)))throw fail('ACTIVE_ORDER_INVALID',400);
 const visits=order.map(id=>pending.find(a=>a.id===id));
 if(!Array.isArray(raw.stops)||raw.stops.length!==visits.length+1)throw fail('ACTIVE_STOPS_INVALID',400);
 const endpoints=raw.stops.map((s,i)=>{
  const id=visits[i]?.id??'$return',label=visits[i]?.place??day.endPlace;
  if(!only(s,['activityId','label','mode','endpoint'])||s.activityId!==id||s.label!==label||!['walk','transit'].includes(s.mode))throw fail('ACTIVE_STOPS_INVALID',400);
  return {id,label,mode:s.mode,endpoint:point(s.endpoint)};
 });
 const origin=point(raw.current);
 // Check a missed protected time before any paid request.
 const overdue=visits.filter(a=>locked(a)&&a.start<raw.readyAt);
 return {day,history,remaining,visits,skip,endpoints,origin,at,departure:raw.readyAt,overdue,explicitOrder:raw.order!==undefined};
}
// Saved identities are already filtered by owner, trip, date, zone and label
// by the store; repeat the exact station match here. Never reuse by name.
function activeSavedPlaces(trip,dayId,saved){
 const day=projectTrip(trip).days.find(d=>d.id===dayId);
 const index=new Map(saved.filter(r=>r.dayId===dayId&&typeof r.placeId==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(r.placeId)).map(r=>[r.stopId,r]));
 const match=(stopId,label)=>{const row=index.get(stopId);return row?.label===label?row.placeId:null};
 const activities=new Map();
 for(const item of day.items.filter(i=>i.kind==='activity'||i.kind==='booking')){
  const id=match(item.id,item.place);
  if(id)activities.set(item.activityId,id);
 }
 return {activities,start:match('$start',day.startPlace),end:match('$end',day.endPlace)};
}
export function activeDayTemplate(trip,dayId,saved=[]){
 validateCoreTrip(trip);const day=trip.days.find(d=>d.id===dayId);if(!day)throw fail('ACTIVE_DAY_INVALID',404);
 const ids=activeSavedPlaces(trip,dayId,saved);
 return {tripId:trip.id,baseRevision:trip.revision,dayId,date:day.date,zone:day.zone,startPlace:day.startPlace,...(ids.start?{startSavedPlaceId:ids.start}:{}),...(ids.end?{endSavedPlaceId:ids.end}:{}),completedIds:day.activities.filter(a=>a.completed).map(a=>a.id),activities:day.activities.map(a=>({id:a.id,title:a.title,place:a.place,start:a.start,duration:a.duration,completed:!!a.completed,protected:locked(a),...(ids.activities.has(a.id)?{savedPlaceId:ids.activities.get(a.id)}:{})})),endPlace:day.endPlace,limits:ACTIVE_LIMITS,note:'أبلغ عن الزيارات المكتملة بالترتيب، واختر نقطة الانطلاق ووقت استعداد مستقبلي ووسيلة كل انتقال. لا GPS تلقائي.'};
}
export function createActiveReplans({store,clock=Date.now,route=computeRoute,env=process.env,fetcher=fetch}={}){
 const refs=new Map(),active=new Set();
 const prune=()=>{for(const [id,r] of refs)if(r.expiresAt<=clock())refs.delete(id)};
 return {
  template:(trip,dayId)=>activeDayTemplate(trip,dayId,store?.listConfirmedPlaces?.(trip.id)??[]),
  async preview(trip,raw){
   const started=clock(),q=prepare(trip,raw,started);prune();
   const key=trip.id;
   if(active.has(key)||active.size>=ACTIVE_LIMITS.maxConcurrent||refs.size>=ACTIVE_LIMITS.maxReviews)throw fail('ACTIVE_BUSY',429);
   const preserved=q.history.map(a=>({...a,completed:true})),changes=[],legs=[];
   let requests=0;
   const blocked=(issue)=>({status:'active_replan_blocked',canApprove:false,baseRevision:trip.revision,dayId:q.day.id,history:preserved,issues:[issue],legs,routeRequests:requests,options:q.visits.filter(a=>!locked(a)).map(a=>({kind:'review_skip',activityId:a.id,title:a.title,requiresNewRouteReview:true})),note:'لم يُحفظ شيء. راجع وقت الاستعداد أو ترتيب الزيارات أو اطلب معاينة تجاوز نشاط مرن صراحة؛ لا تحرك الحجز.'});
   for(const [id,r] of refs)if(r.tripId===trip.id)refs.delete(id);
   if(q.overdue.length)return blocked({code:'ACTIVE_PROTECTED_APPOINTMENT_MISSED',activityId:q.overdue[0].id});
   active.add(key);
   try{
    let from=q.origin,departure=q.departure;
    const scheduled=[];
    for(const [i,stop] of q.endpoints.entries()){
     const a=q.visits[i],deadline=a?(locked(a)?a.start:Math.min(a.latest??q.day.end,q.day.end)-a.duration):q.day.end;
     const departureMs=q.at(departure);
     if(clock()>=q.at(q.departure)||clock()-started>=ACTIVE_LIMITS.ttlMinutes*MIN)throw fail('ACTIVE_REVIEW_EXPIRED');
     if(departure>deadline)return blocked({code:locked(a??{})?'ACTIVE_PROTECTED_ARRIVAL_CONFLICT':'ACTIVE_WINDOW_CONFLICT',activityId:stop.id});
     let arrival=departure,rawArrival=departure,transit=null,buffer=0;
     if(from.key!==stop.endpoint.key){
      if(requests>=ACTIVE_LIMITS.routeRequests)throw fail('ACTIVE_ROUTE_BUDGET');
      requests++;
      try{
       const endpoint=stop.endpoint,departureTime=localInstant(q.day.date,departure,q.day.zone);
       const r=await route({...(from.point?{originPoint:from.point}:{originPlaceId:from.placeId}),...(endpoint.point?{destinationPoint:endpoint.point}:{destinationPlaceId:endpoint.placeId}),mode:stop.mode,...(stop.mode==='transit'?{departureTime}:{})},{env,fetcher});
       if(r?.status!=='provider_response'||r.source!=='Google Maps'||!int(r.durationMinutes,0,1440))throw fail('ACTIVE_INVALID_ROUTE');
       transit=stop.mode==='transit'?transitTimeline(r,departureTime,q.day):null;
       rawArrival=departure+Math.ceil(((transit?.arrivalMs??departureMs+r.durationMinutes*MIN)-departureMs)/MIN);
       buffer=ACTIVE_LIMITS.bufferMinutes;arrival=rawArrival+buffer;
       if(!int(arrival,departure,q.day.end)||q.at(arrival)-departureMs!==(arrival-departure)*MIN)throw fail('ACTIVE_ARRIVAL_OUTSIDE_DAY');
      }catch(e){return blocked({code:code(e),activityId:stop.id})}
     }
     legs.push({toActivityId:stop.id,mode:stop.mode,departure,estimatedArrival:rawArrival,bufferedArrival:arrival,bufferMinutes:buffer,...(transit?{transit}:{})});
     if(arrival>deadline)return blocked({code:a&&locked(a)?'ACTIVE_PROTECTED_ARRIVAL_CONFLICT':'ACTIVE_WINDOW_CONFLICT',activityId:stop.id,arrival,deadline});
     if(a){
      const start=locked(a)?a.start:Math.max(arrival,a.earliest??q.day.start,q.explicitOrder?q.day.start:a.start);
      if(start<arrival||start+a.duration>Math.min(a.latest??q.day.end,q.day.end))return blocked({code:'ACTIVE_WINDOW_CONFLICT',activityId:a.id});
      scheduled.push({...a,start});if(start!==a.start)changes.push({activityId:a.id,kind:'move',from:a.start,to:start});
      departure=start+a.duration;from=stop.endpoint;
     }
    }
    // A previously completed visit remains byte-for-byte intact except
    // for adding completed=true when explicitly reported by the traveler.
    const skipped=q.remaining.filter(a=>q.skip.includes(a.id));
    for(const a of skipped)changes.push({activityId:a.id,kind:'skip',from:a.start,to:null});
    const next=structuredClone(trip);next.routes=[];
    const day=next.days.find(d=>d.id===q.day.id);
    day.activities=[...preserved,...scheduled];
    day.skippedActivities=[...(day.skippedActivities??[]),...skipped.map(a=>({activity:a,provenance:'user_approved_skip'}))];
    day.activeResume={departure:q.departure,afterActivityId:preserved.at(-1)?.id??null};
    validateCoreTrip(next);
    const transitions=projectTrip(next).days.find(d=>d.id===day.id).items.filter(i=>i.kind==='transition').slice(preserved.length);
    if(transitions.length!==legs.length)throw fail('ACTIVE_TRANSITION_MISMATCH');
    const choices=transitions.map((t,i)=>({dayId:day.id,transitionId:t.id,mode:legs[i].mode}));
    const expiresAt=Math.min(q.at(q.departure),started+ACTIVE_LIMITS.ttlMinutes*MIN);
    if(clock()>=expiresAt)throw fail('ACTIVE_REVIEW_EXPIRED');
    const reviewId=randomUUID();
    for(const [id,r] of refs)if(r.tripId===trip.id)refs.delete(id);
    // No current coordinates, provider responses or train times in the
    // reference. Only the proposed schedule and chosen travel modes.
    refs.set(reviewId,{tripId:trip.id,baseRevision:trip.revision,fingerprint:hash(trip),dayId:day.id,next,choices,expiresAt,skipIds:[...q.skip]});
    return {status:'active_replan_ready',canApprove:true,reviewId,expiresAt:new Date(expiresAt).toISOString(),baseRevision:trip.revision,dayId:day.id,history:preserved,remaining:scheduled,skipped,changes,legs,routeRequests:requests,note:'معاينة تقديرات النقل لبقية اليوم فقط. المواعيد الثابتة محفوظة. لا ضمان تشغيل أو وصول أو توفر، ولا حفظ حتى الاعتماد.'};
   }finally{active.delete(key)}
  },
  approve(trip,raw){
   prune();
   if(active.has(trip.id))throw fail('ACTIVE_BUSY',429);
   if(!only(raw,['reviewId','baseRevision','acceptChanges','acceptSkipIds'])||!uuid(raw.reviewId)||raw.acceptChanges!==true||!Array.isArray(raw.acceptSkipIds))throw fail('ACTIVE_APPROVAL_INVALID',400);
   const r=refs.get(raw.reviewId);
   if(!r||r.tripId!==trip.id||r.baseRevision!==trip.revision||raw.baseRevision!==trip.revision||r.fingerprint!==hash(trip))throw fail('ACTIVE_REVIEW_STALE');
   if(JSON.stringify([...raw.acceptSkipIds].sort())!==JSON.stringify([...r.skipIds].sort()))throw fail('ACTIVE_SKIP_APPROVAL_REQUIRED');
   if(trip.revision>=Number.MAX_SAFE_INTEGER)throw fail('ACTIVE_REVISION_INVALID');
   const next={...r.next,revision:trip.revision+1};
   if(!store.saveActiveReviewed(next,trip.revision,r.dayId,r.choices))throw fail('ACTIVE_REVIEW_STALE');
   refs.delete(raw.reviewId);
   return {status:'active_replan_saved',trip:next,model:store.getModel(trip.id),routeEvidencePersisted:false,routeRecheckRequired:true,bookingChanged:false};
  }
 };
}
