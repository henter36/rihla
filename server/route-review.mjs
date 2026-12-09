import {coordinates} from './routing-point.mjs';
import {checkPlaceId} from './place-id-check.mjs';
import {savedSelections,diagnoseObsoletePlace} from './obsolete-place-review.mjs';
import {savedOvernightDependencies,attachRequiredOvernightPlaces} from './overnight-boundary.mjs';
// Short-lived server-side route review for one existing proposal.
// Persist user-selected modes and the unchanged schedule, not Google estimates.
import {createHash,randomUUID} from 'node:crypto';
import {assess} from '../core/dist/engine.js';
import {projectTrip,validateCoreTrip} from './trip-model.mjs';
import {localInstant,transitTimeline} from './research-transport.mjs';
import {computeRoute} from './providers.mjs';
const fail=code=>Object.assign(Error(code),{code});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const int=(x,a,b)=>Number.isSafeInteger(x)&&x>=a&&x<=b;
const modes=['walk','transit'],MIN=60000,DAY=1440*MIN;
const placeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const only=(o,keys)=>obj(o)&&Object.keys(o).every(k=>keys.includes(k));
const locked=a=>!!(a.fixed||a.completed||a.bookingKey);
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const codeOf=e=>typeof e?.code==='string'&&/^[A-Z_]{1,70}$/.test(e.code)?e.code:'ROUTE_REVIEW_FAILED';
export const ROUTE_REVIEW_LIMITS=Object.freeze({requests:24,transitions:60,ttlMinutes:10,bufferMinutes:5,maxReviews:100,maxConcurrent:4,notFinancialCap:true});
function affectedDays(current,next,proposal){
 const ids=proposal.affected;
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||current.days.length!==next.days.length){throw fail('ROUTE_SELECTION_MISMATCH')}
 const affected=new Set(ids);
 if(ids.some(id=>!current.days.some(day=>day.id===id))){throw fail('ROUTE_SELECTION_MISMATCH')}
 for(const [i,day] of current.days.entries()){
  const proposed=next.days[i];
  if(proposed.id!==day.id){throw fail('ROUTE_DAY_CHANGED')}
  if(!affected.has(day.id)&&JSON.stringify(day)!==JSON.stringify(proposed)){throw fail('ROUTE_DAY_CHANGED')}
 }
 return affected;
}
function checked(current,proposal){
 if(!proposal||current.id!==proposal.next?.id||current.revision!==proposal.baseRevision||proposal.next.revision!==current.revision)throw fail('ROUTE_PROPOSAL_STALE');
 const next=validateCoreTrip(proposal.next),affected=affectedDays(current,next,proposal);
 for(const d of current.days){
  const n=next.days.find(x=>x.id===d.id);
  if(!n||d.date!==n.date||d.zone!==n.zone)throw fail('ROUTE_DAY_CHANGED');
  for(const a of d.activities.filter(locked)){
   const copy=n.activities.find(x=>x.id===a.id);
   if(!copy||JSON.stringify(copy)!==JSON.stringify(a))throw fail('PROTECTED_ACTIVITY_CHANGED');
  }
 }
 if(next.days.some(d=>affected.has(d.id)&&(d.activeResume||d.activities.some(a=>a.completed)))){throw fail('ACTIVE_DAY_REPLAN_REQUIRED')}
 // The core's single-mode route assessment is superseded only by the
 // complete per-leg review below, never its other structural constraints.
 const issues=assess({...next,routes:[]}).filter(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED'&&(i.code==='DAY_CONTINUITY'||affected.has(i.day)));
 if(issues.length)throw fail('ROUTE_PROPOSAL_CONSTRAINTS');
 const model=projectTrip(next);
 return {next,model,affected,fingerprint:hash([current,proposal])};
}
function attachSavedPlaces(days,saved){
 const byStation=new Map(saved.map(row=>[JSON.stringify([row.dayId,row.stopId]),row]));
 for(const day of days){
  for(const stop of day.stops){
   const row=byStation.get(JSON.stringify([day.dayId,stop.id]));
   if(row?.label===stop.label&&placeId(row.placeId)){
    stop.savedPlaceId=row.placeId;
    stop.savedAt=row.savedAt;
   }
  }
 }
}
// Retain a mode only for the same adjacency and endpoint labels.
function retainedModeChoices(current,choices){
 const selected=new Map(choices.filter(c=>modes.includes(c.mode)).map(c=>[c.transitionId,c]));
 const retained=new Map();
 for(const day of projectTrip(current).days){
  for(const edge of day.items.filter(i=>i.kind==='transition')){
   const choice=selected.get(edge.id);
   if(choice?.dayId===day.id)retained.set(edge.id,{from:edge.from,to:edge.to,mode:choice.mode});
  }
 }
 return retained;
}
function legMode(edge,day,retained){
 const previous=retained.get(edge.id);
 if(previous?.from===edge.from&&previous?.to===edge.to)return previous.mode;
 return modes.includes(day.mode)?day.mode:'walk';
}
export function routeReviewTemplate(current,proposal,saved=[],choices=[]){
 const {next,model,affected,fingerprint}=checked(current,proposal);
 const retained=retainedModeChoices(current,choices);
 const days=model.days.filter(d=>affected.has(d.id)).map(d=>{
  const edges=d.items.filter(i=>i.kind==='transition');
  const stops=[{id:'$start',label:d.startPlace,placeId:'',confirmed:false},...d.items.filter(i=>i.kind==='activity'||i.kind==='booking').map(i=>({id:i.id,label:i.place,placeId:'',confirmed:false})),{id:'$end',label:d.endPlace,placeId:'',confirmed:false}];
  return {dayId:d.id,date:d.date,zone:d.zone,stops,legs:edges.map(e=>({transitionId:e.id,from:e.fromItemId,to:e.toItemId,departure:e.earliestDeparture,deadline:e.arrivalDeadline,mode:legMode(e,d,retained)}))};
 });
 attachSavedPlaces(days,saved);
 attachRequiredOvernightPlaces(current,days,saved);
 return {tripId:next.id,baseRevision:next.revision,fingerprint,days,canApprove:false};
}
function selectedDay(d,s){
 if(s?.dayId!==d.dayId){throw fail('ROUTE_SELECTION_MISMATCH')}
 if(!only(s,['dayId','date','zone','stops','legs'])||s.date!==d.date||s.zone!==d.zone||!Array.isArray(s.stops)||s.stops.length!==d.stops.length||!Array.isArray(s.legs)||s.legs.length!==d.legs.length){throw fail('ROUTE_SELECTION_INVALID')}
 return s;
}
function confirmedStop(stop,c){
 if(!only(c,['id','label','placeId','point','confirmed'])||c.id!==stop.id||c.label!==stop.label||c.confirmed!==true){throw fail('ROUTE_PLACE_CONFIRMATION_REQUIRED')}
 const point=coordinates(c.point);
 if(c.point!==undefined?(!point||c.placeId!==undefined&&c.placeId!==''):!placeId(c.placeId)){throw fail('ROUTE_PLACE_CONFIRMATION_REQUIRED')}
 return point?{point,key:JSON.stringify(['point',point.latitude,point.longitude])}:{placeId:c.placeId,key:JSON.stringify(['placeId',c.placeId])};
}
function selectedLeg(d,edge,leg,ids,now){
 if(!only(leg,['transitionId','from','to','departure','deadline','mode'])||['transitionId','from','to','departure','deadline'].some(k=>edge[k]!==leg[k])||!modes.includes(leg.mode)){throw fail('ROUTE_LEG_SELECTION_INVALID')}
 if(!int(edge.departure,0,1439)||!int(edge.deadline,edge.departure,1439)){throw fail('OVERNIGHT_OR_INVALID_WINDOW')}
 const departureTime=localInstant(d.date,edge.departure,d.zone),deadlineTime=localInstant(d.date,edge.deadline,d.zone),ms=Date.parse(departureTime),deadlineMs=Date.parse(deadlineTime);
 if(deadlineMs-ms!==(edge.deadline-edge.departure)*MIN){throw fail('ROUTE_CLOCK_TRANSITION_UNSUPPORTED')}
 if(ms<=now){throw fail('ROUTE_DEPARTURE_NOT_FUTURE')}
 const from=ids.get(edge.from),to=ids.get(edge.to),fromId=from.key,toId=to.key;
 if(leg.mode==='transit'&&fromId!==toId&&ms>now+100*DAY){throw fail('TRANSIT_DATE_OUT_OF_RANGE')}
 return {...edge,fromItemId:edge.from,toItemId:edge.to,mode:leg.mode,dayId:d.dayId,date:d.date,zone:d.zone,fromId,toId,from,to,departureTime,ms,deadlineMs};
}
function checkSelectionHeader(template,selection){
 if(!only(selection,['tripId','baseRevision','fingerprint','days','compareBlockedMode'])||selection.compareBlockedMode!==undefined&&typeof selection.compareBlockedMode!=='boolean'||selection.tripId!==template.tripId||selection.baseRevision!==template.baseRevision||selection.fingerprint!==template.fingerprint||!Array.isArray(selection.days)||selection.days.length!==template.days.length){throw fail('ROUTE_SELECTION_MISMATCH')}
}
function validateSelection(template,selection,now,tripDays,budget){
 checkSelectionHeader(template,selection);
 const all=[],choices=[],confirmedPlaces=[];
 let previousEnd=null,previousIndex=-2,firstDeparture=Infinity;
 const positions=new Map(tripDays.map((day,index)=>[day.id,index]));
 for(const [index,d] of template.days.entries()){
  const s=selectedDay(d,selection.days[index]);
  const ids=new Map(d.stops.map((stop,i)=>[stop.id,confirmedStop(stop,s.stops[i])]));
  for(const stop of d.stops){
   const selected=ids.get(stop.id);
   if(selected.placeId){confirmedPlaces.push({dayId:d.dayId,stopId:stop.id,label:stop.label,placeId:selected.placeId})}
  }
  const position=positions.get(d.dayId);
  if(previousEnd!==null&&position===previousIndex+1&&previousEnd!==ids.get('$start').key){throw fail('ROUTE_OVERNIGHT_BASE_MISMATCH')}
  previousEnd=ids.get('$end').key;
  previousIndex=position;
  for(const [i,edge] of d.legs.entries()){
   const leg=selectedLeg(d,edge,s.legs[i],ids,now);
   firstDeparture=Math.min(firstDeparture,leg.ms);
   all.push(leg);
   choices.push({dayId:d.dayId,transitionId:edge.transitionId,mode:leg.mode});
  }
 }
 validateReviewBudget(all,budget);
 return {all,choices,confirmedPlaces,firstDeparture,compareBlockedMode:selection.compareBlockedMode===true};
}
// A single review may contain the exact same provider query more than once.
 // Share only that query in this review; each leg still checks its own window.
function routeInput(e,mode){
 return {...(e.from.point?{originPoint:e.from.point}:{originPlaceId:e.from.placeId}),...(e.to.point?{destinationPoint:e.to.point}:{destinationPlaceId:e.to.placeId}),mode,...(mode==='transit'?{departureTime:e.departureTime}:{})};
}
function validateReviewBudget(all,budget){
 const distinct=new Set(all.filter(e=>e.fromId!==e.toId).map(e=>JSON.stringify(routeInput(e,e.mode))));
 if(!all.length||all.length>budget.transitions||distinct.size>budget.requests){throw fail('ROUTE_REVIEW_BUDGET_EXCEEDED')}
}
export const LONG_TRIP_ROUTE_BUDGET=Object.freeze({requests:60,transitions:84});
function configuredLongBudget(options){
 if(options===undefined)return null;
 if(!only(options,['requests','transitions'])||!int(options.requests,1,Number.MAX_SAFE_INTEGER)||!int(options.transitions,1,Number.MAX_SAFE_INTEGER)){throw fail('ROUTE_REVIEW_BUDGET_INVALID')}
 return Object.freeze({requests:options.requests,transitions:options.transitions});
}
async function withinReview(invoke,signal){
 signal.throwIfAborted();
 let abort;
 const expired=new Promise((_,reject)=>{
  abort=()=>reject(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
 });
 try{return await Promise.race([expired,Promise.resolve().then(()=>{signal.throwIfAborted();return invoke()})])}
 finally{signal.removeEventListener('abort',abort)}
}
function reviewReader(route,env,fetcher,signal,onRequest){
 const cache=new Map();
 return async input=>{
  const key=JSON.stringify(input);
  if(cache.has(key))return cache.get(key);
  signal.throwIfAborted();
  onRequest();
  const result=withinReview(()=>route(input,{env,fetcher,signal}),signal);
  cache.set(key,result);
  return result;
 };
}
export function createRouteReviews({clock=Date.now,route=computeRoute,listConfirmedPlaces,forgetObsoleteConfirmedPlace,listTransportChoices,diagnostic=checkPlaceId,longTripBudget}={}){
 const longBudget=configuredLongBudget(longTripBudget);
 const templateFor=(current,proposal)=>routeReviewTemplate(current,proposal,listConfirmedPlaces?.(current.id)??[],listTransportChoices?.(current.id)??[]);
 const refs=new Map(),active=new Set();
 function prune(now){for(const [id,r] of refs)if(r.expiresAt<=now)refs.delete(id)}
 return {
  template:templateFor,
  async review(current,proposalId,proposal,selection,{env=process.env,fetcher=fetch}={}){
   const started=clock(),saved=listConfirmedPlaces?.(current.id)??[],template=routeReviewTemplate(current,proposal,saved,listTransportChoices?.(current.id)??[]);
   const budget=current.days.length>7&&longBudget?longBudget:ROUTE_REVIEW_LIMITS;
   const {all,choices,confirmedPlaces,firstDeparture,compareBlockedMode}=validateSelection(template,selection,started,current.days,budget);
   const reused=savedSelections(template,confirmedPlaces);
   const boundary=savedOvernightDependencies(current,template,confirmedPlaces,saved);
   prune(started);
   const key=hash([current.id,proposalId]);
   if(active.has(key)||active.size>=ROUTE_REVIEW_LIMITS.maxConcurrent)throw fail('ROUTE_REVIEW_BUSY');
   if(refs.size+active.size>=ROUTE_REVIEW_LIMITS.maxReviews)throw fail('ROUTE_REVIEW_CAPACITY');
   const deadline=Math.min(firstDeparture,started+ROUTE_REVIEW_LIMITS.ttlMinutes*MIN);
   const remaining=deadline-clock();
   if(remaining<=0)throw fail('ROUTE_REVIEW_EXPIRED');
   const controller=new AbortController(),signal=controller.signal;
   const timer=setTimeout(()=>controller.abort(fail('ROUTE_REVIEW_EXPIRED')),remaining);
   active.add(key);
   for(const [id,r] of refs)if(r.tripId===current.id&&r.proposalId===proposalId)refs.delete(id);
   try{
    const legs=[];let requests=0;
    const readRoute=reviewReader(route,env,fetcher,signal,()=>{
     if(requests>=budget.requests){throw fail('ROUTE_REVIEW_BUDGET_EXCEEDED')}
     requests++;
    });
    for(const e of all){
     signal.throwIfAborted();
     if(clock()>=deadline)throw fail('ROUTE_REVIEW_EXPIRED');
     let arrival=e.departure,status=e.from.point?'same_confirmed_point':'same_confirmed_place_id',durationMinutes=0,transit=null,bufferMinutes=0;
     if(e.fromId!==e.toId){
      let result;
      try{
       result=await readRoute(routeInput(e,e.mode));
       if(result?.status!=='provider_response'||result.source!=='Google Maps'||!int(result.durationMinutes,0,1440))throw fail('INVALID_ROUTE_RESULT');
       // Transit requires real provider stop/timing evidence. Walking is an
       // estimate checked against the user's exact window, not live traffic.
       if(e.mode==='transit')transit=transitTimeline(result,e.departureTime,e);
       durationMinutes=result.durationMinutes;bufferMinutes=ROUTE_REVIEW_LIMITS.bufferMinutes;
       const arrivalMs=(transit?.arrivalMs??(e.ms+durationMinutes*MIN))+bufferMinutes*MIN;
       arrival=e.departure+Math.ceil((arrivalMs-e.ms)/MIN);
       if(arrivalMs>e.deadlineMs||arrival>e.deadline)throw fail('ROUTE_ARRIVAL_CONFLICT');
       status='provider_estimate_reviewed';
      }catch(error){
       signal.throwIfAborted();
       const code=codeOf(error);
       const boundedDiagnostic=typeof diagnostic==='function'?(id,options)=>withinReview(()=>diagnostic(id,{...options,signal}),signal):undefined;
       const obsolete=await diagnoseObsoletePlace({code,leg:e,reused:[...reused,...boundary],diagnostic:boundedDiagnostic,forget:forgetObsoleteConfirmedPlace,current,env,fetcher,remaining:budget.requests-requests,isLive:()=>!signal.aborted&&clock()<deadline});
       signal.throwIfAborted();
       requests+=obsolete.requests;
       if(obsolete.issues.length){
        for(const [id,ref] of refs){if(ref.tripId===current.id){refs.delete(id)}}
        return {status:'route_review_blocked',canApprove:false,requests,legs,issues:obsolete.issues};
       }
       let comparison;
       if(compareBlockedMode&&code==='ROUTE_ARRIVAL_CONFLICT'){
        const mode=e.mode==='walk'?'transit':'walk',option={mode,status:'not_checked',fitsWindow:false};
        const comparisonAt=clock();
        if(requests>=budget.requests)option.reason='ROUTE_REVIEW_BUDGET_EXCEEDED';
        else if(comparisonAt>=firstDeparture||comparisonAt-started>=ROUTE_REVIEW_LIMITS.ttlMinutes*MIN)option.reason='ROUTE_REVIEW_EXPIRED';
        else if(mode==='transit'&&e.ms>comparisonAt+100*DAY)option.reason='TRANSIT_DATE_OUT_OF_RANGE';
        else {
         try{
          const other=await readRoute(routeInput(e,mode));
          if(other?.status!=='provider_response'||other.source!=='Google Maps'||!int(other.durationMinutes,0,1440))throw fail('INVALID_ROUTE_RESULT');
          if(clock()>=firstDeparture||clock()-started>=ROUTE_REVIEW_LIMITS.ttlMinutes*MIN)throw fail('ROUTE_REVIEW_EXPIRED');
          const timeline=mode==='transit'?transitTimeline(other,e.departureTime,e):null;
          const arrivalMs=(timeline?.arrivalMs??(e.ms+other.durationMinutes*MIN))+ROUTE_REVIEW_LIMITS.bufferMinutes*MIN;
          const alternativeArrival=e.departure+Math.ceil((arrivalMs-e.ms)/MIN);
          Object.assign(option,{status:'provider_estimate',arrival:alternativeArrival,durationMinutes:other.durationMinutes,bufferMinutes:ROUTE_REVIEW_LIMITS.bufferMinutes,fitsWindow:arrivalMs<=e.deadlineMs&&alternativeArrival<=e.deadline,...(timeline?{transit:timeline}:{})});
         }catch(otherError){signal.throwIfAborted();option.status='unavailable';option.reason=codeOf(otherError)}
        }
        comparison={dayId:e.dayId,transitionId:e.transitionId,selectedMode:e.mode,departure:e.departure,deadline:e.deadline,selectedArrival:arrival,alternative:option,canApprove:false,note:'بديل لنفس المحطات والموعد فقط؛ اختر الوسيلة ثم أعد مراجعة الجدول. لا تغيير تلقائي.'};
       }
       return {status:'route_review_blocked',canApprove:false,requests,legs,issues:[{dayId:e.dayId,transitionId:e.transitionId,code}],...(code==='ROUTE_ARRIVAL_CONFLICT'&&e.mode==='walk'?{blockedLeg:{dayId:e.dayId,transitionId:e.transitionId,mode:e.mode,departure:e.departure,deadline:e.deadline,durationMinutes,bufferMinutes}}:{}),...(comparison?{modeComparison:comparison}:{})};
      }
     }
     legs.push({dayId:e.dayId,transitionId:e.transitionId,mode:e.mode,status,departure:e.departure,arrival,deadline:e.deadline,durationMinutes,bufferMinutes,...(transit?{transit}:{})});
    }
    signal.throwIfAborted();
    const now=clock(),expiresAt=deadline;
    if(now>=expiresAt)throw fail('ROUTE_REVIEW_EXPIRED');
    // Only a successful review creates a reference. For the owner-scoped
    // store, retain explicit Place IDs in memory until approval or expiry.
    // No provider response, timings or coordinates are retained.
    const reviewId=randomUUID();
    for(const [id,r] of refs)if(r.tripId===current.id&&r.proposalId===proposalId)refs.delete(id);
    refs.set(reviewId,{tripId:current.id,proposalId,revision:current.revision,fingerprint:template.fingerprint,expiresAt,choices,...(listConfirmedPlaces?{confirmedPlaces,reused:[...reused,...boundary]}:{})});
    return {status:'route_review_ready',canApprove:true,reviewId,expiresAt:new Date(expiresAt).toISOString(),requests,legs,note:'مراجعة تقديرات المزود للجدول المحدد، لا ضمان وصول أو تأكيد تشغيل أو حجز. لا تحفظ الاستجابة.'};
   }finally{clearTimeout(timer);active.delete(key)}
  },
  approve(current,proposalId,proposal,reviewId,save){
   const now=clock();prune(now);
   if(active.has(hash([current.id,proposalId])))throw fail('ROUTE_REVIEW_BUSY');
   const r=refs.get(reviewId);
   if(!r||r.tripId!==current.id||r.proposalId!==proposalId||r.revision!==current.revision)throw fail('ROUTE_REVIEW_REQUIRED');
   const {next,affected,fingerprint}=checked(current,proposal);
   if(r.fingerprint!==fingerprint)throw fail('ROUTE_REVIEW_REQUIRED');
   if(current.revision>=Number.MAX_SAFE_INTEGER)throw fail('ROUTE_PROPOSAL_STALE');
   // Never write provider estimates or stale legacy route evidence.
   const approved={...structuredClone(next),revision:current.revision+1,routes:[]};
   if(!save(approved,current.revision,r.choices,proposalId,[...affected],r.confirmedPlaces,r.reused))throw fail('ROUTE_PROPOSAL_STALE');
   refs.delete(reviewId);
   return {trip:approved,status:'schedule_saved_after_route_review',routeEvidencePersisted:false,routeRecheckRequired:true,note:'حُفظ الجدول واختيار الوسائل، لا بيانات المزود. أعد مراجعة الانتقالات عند القراءة أو التغيير.'};
  }
 };
}
// Existing no-travel edits remain compatible. Cross-location approvals
// must use server review, including any legacy verified route data.
export function needsRouteReview(trip){
 return trip.days.some(d=>new Set([d.startPlace,...d.activities.map(a=>a.place),d.endPlace]).size>1);
}
