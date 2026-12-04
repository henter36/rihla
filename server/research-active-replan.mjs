// Active-day replanning: explicitly supplied traveler state, no GPS reads,
// booking mutations, automatic skips or persistent changes.
import {createHash} from 'node:crypto';
import {geoManifest,validateSelections} from './research-geo.mjs';
import {localInstant,previewTransport} from './research-transport.mjs';
import {normalizePreferences} from './research-preferences.mjs';
import {normalizeActivityPreferences} from './research-activity-preferences.mjs';
const fail=code=>Object.assign(Error(code),{code});
const text=(v,max=500)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const int=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(s);
const locked=a=>!!(a.fixed||a.bookingKey||a.completed);
const digest=t=>createHash('sha256').update(JSON.stringify(t)).digest('hex');
const MIN=60000;
export const REPLAN_LIMITS=Object.freeze({stateFreshnessMinutes:10,maxActivities:40,routeRequests:24,notFinancialCap:true});
function localClock(ms,zone){
 const rounded=Math.ceil(ms/MIN)*MIN;
 const f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const p=Object.fromEntries(f.formatToParts(new Date(rounded)).map(x=>[x.type,x.value]));
 const date=p.year+'-'+p.month+'-'+p.day,minute=Number(p.hour)*60+Number(p.minute);
 if(Date.parse(localInstant(date,minute,zone))!==rounded)throw fail('REPLAN_CLOCK_TRANSITION');
 return {date,minute};
}
function tripDay(saved,dayId){
 const trip=saved?.result?.preview?.trip;
 if(!trip||!text(trip.id)||!int(trip.revision,1,Number.MAX_SAFE_INTEGER)||!Array.isArray(trip.days))throw fail('INVALID_REPLAN_TRIP');
 const day=trip.days.find(d=>d.id===dayId);
 if(!day||!Array.isArray(day.activities)||day.activities.length>REPLAN_LIMITS.maxActivities||!int(day.start,0,1439)||!int(day.end,day.start+1,1440))throw fail('INVALID_REPLAN_DAY');
 const ids=new Set();let cursor=day.start;
 for(const a of day.activities){
  if(!text(a.id)||ids.has(a.id)||!text(a.place)||!text(a.title)||!int(a.start,cursor,day.end-1)||!int(a.duration,1,day.end-a.start)||!int(a.earliest??0,0,1440)||!int(a.latest??day.end,0,1440)||a.start<(a.earliest??0)||a.start+a.duration>(a.latest??day.end))throw fail('INVALID_REPLAN_ACTIVITY');
  ids.add(a.id);cursor=a.start+a.duration;
 }
 return {trip,day};
}
export function replanTemplate(saved,dayId){
 const {trip,day}=tripDay(saved,dayId);
 return {tripId:trip.id,baseRevision:trip.revision,tripFingerprint:digest(trip),dayId,date:day.date,zone:day.zone,capturedAt:null,readyAt:null,currentPlace:{label:'',placeId:'',confirmed:false},carState:'none',allowedModes:day.mode==='walk'||day.mode==='transit'?[day.mode]:[],activityStates:day.activities.map(a=>({id:a.id,state:a.completed?'completed':'pending'})),transportPreferences:saved.result.preview.transportPreferences??{}};
}
function checkedState(saved,state,now){
 const {trip,day}=tripDay(saved,state?.dayId);
 if(state.tripId!==trip.id||state.baseRevision!==trip.revision||state.tripFingerprint!==digest(trip)||state.date!==day.date||state.zone!==day.zone)throw fail('REPLAN_STATE_MISMATCH');
 if(!Number.isFinite(now)||typeof state.capturedAt!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(state.capturedAt))throw fail('INVALID_REPLAN_CLOCK');
 const captured=Date.parse(state.capturedAt);
 if(!Number.isFinite(captured)||new Date(captured).toISOString().slice(0,19)!==state.capturedAt.slice(0,19)||captured>now||now-captured>REPLAN_LIMITS.stateFreshnessMinutes*MIN)throw fail('REPLAN_STATE_STALE');
 const clock=localClock(now,day.zone),observed=localClock(captured,day.zone);
 if(clock.date!==day.date||observed.date!==day.date)throw fail('REPLAN_NOT_ACTIVE_DATE');
 if(!int(state.readyAt,0,1439)||state.readyAt<observed.minute)throw fail('INVALID_READY_TIME');
 const start=Math.max(day.start,clock.minute,state.readyAt);
 if(start>=day.end)throw fail('REPLAN_DAY_ENDED');
 localInstant(day.date,start,day.zone);
 const c=state.currentPlace;
 if(!c||c.confirmed!==true||!text(c.label)||!validId(c.placeId))throw fail('CURRENT_PLACE_CONFIRMATION_REQUIRED');
 if(!['none','at_current','elsewhere'].includes(state.carState))throw fail('INVALID_CAR_STATE');
 if(state.carState==='elsewhere')throw fail('PARKED_CAR_RECOVERY_REVIEW');
 if(!Array.isArray(state.allowedModes)||!state.allowedModes.length||state.allowedModes.length>3||new Set(state.allowedModes).size!==state.allowedModes.length||!state.allowedModes.every(m=>['walk','car','transit'].includes(m))||state.allowedModes.includes('car')&&state.carState!=='at_current')throw fail('INVALID_REPLAN_MODES');
 const preferences=normalizePreferences(state.transportPreferences);
 if(!Array.isArray(state.activityStates)||state.activityStates.length!==day.activities.length)throw fail('INVALID_ACTIVITY_STATES');
 const history=[],remaining=[];let seenPending=false,inProgress=false;
 for(const [i,a] of day.activities.entries()){
  const s=state.activityStates[i];
  if(s?.id!==a.id||!['completed','skipped','in_progress','pending'].includes(s.state)||a.completed&&s.state!=='completed')throw fail('INVALID_ACTIVITY_STATES');
  if(s.state==='pending'){seenPending=true;remaining.push(a);continue;}
  if(seenPending||inProgress)throw fail('ACTIVITY_STATES_NOT_PREFIX');
  if(s.state==='skipped'&&locked(a))throw fail('PROTECTED_ACTIVITY_SKIP');
  if(['completed','in_progress'].includes(s.state)&&a.start>observed.minute&&locked(a))throw fail('PROTECTED_ACTIVITY_NOT_STARTED');
  if(s.state==='in_progress'){
   if(a.place!==c.label||state.readyAt<clock.minute)throw fail('IN_PROGRESS_LOCATION_OR_TIME_REQUIRED');
   inProgress=true;
  }
  history.push({activity:{...a},reportedState:s.state,provenance:'user_reported_not_independently_verified'});
 }
 const p=normalizeActivityPreferences(saved.result.preview.activityPreferences??saved.input?.activityPreferences);
 // Keep the minimum inter-activity gap after a currently running visit.
 // Completed history has no recorded actual finish time: flag for review.
 const gap=p?.minGapMinutes??0;
 const departure=inProgress?start+gap:start;
 if(departure>=day.end)throw fail('REPLAN_DAY_ENDED');
 return {trip,day,history,remaining,departure,preferences,p};
}
export function prepareReplan(saved,state,selection,{now=Date.now()}={}){
 const {trip,day,history,remaining,departure,preferences,p}=checkedState(saved,state,now);
 const original=geoManifest(saved),old=validateSelections(original,selection);
 const identities=new Map(original.places.filter(x=>old.selected.has(x.slot)).map(x=>[x.label,old.selected.get(x.slot)]));
 const current=state.currentPlace;
 if(identities.has(current.label)&&identities.get(current.label)!==current.placeId)throw fail('CURRENT_PLACE_ID_CONFLICT');
 identities.set(current.label,current.placeId);
 if(history.some(h=>h.reportedState==='in_progress')&&old.missing.some(m=>m.label===current.label))throw fail('IN_PROGRESS_VENUE_UNCONFIRMED');
 const working={...saved,result:{...saved.result,preview:{...saved.result.preview,trip:{...trip,days:[{...day,start:departure,startPlace:current.label,activities:remaining.map(a=>({...a}))}],routes:[]}}}};
 const manifest=geoManifest(working);
 const nextSelection={fingerprint:manifest.fingerprint,places:Object.fromEntries(manifest.places.map(x=>[x.slot,{placeId:identities.get(x.label)??'',confirmed:identities.has(x.label)}]))};
 const missing=validateSelections(manifest,nextSelection).missing;
 const policy={fingerprint:manifest.fingerprint,preferences,days:[{dayId:day.id,carAtStart:state.carState==='at_current',legs:[...remaining.map(a=>({to:a.id,modes:[...state.allowedModes]})),{to:'$return',modes:[...state.allowedModes]}]}]};
 const warnings=['ACTIVITY_AVAILABILITY_RECHECK_REQUIRED','WEATHER_AND_DISRUPTION_RECHECK_REQUIRED'];
 if(history.some(h=>h.reportedState==='completed')&&(p?.minGapMinutes??0)>0)warnings.push('ACTUAL_COMPLETION_GAP_UNVERIFIED');
 if(state.carState==='at_current')warnings.push('PARKING_AND_RENTAL_TERMS_UNVERIFIED');
 return {status:'active_day_replan_prepared',canApprove:false,tripId:trip.id,baseRevision:trip.revision,tripFingerprint:state.tripFingerprint,dayId:day.id,date:day.date,departure,history,remaining:remaining.map(a=>({id:a.id,title:a.title,originalStart:a.start,protected:locked(a)})),missing,warnings,working,manifest,selection:nextSelection,policy,minActivityGap:p?.minGapMinutes??0,routeRequestsAttempted:0};
}
export async function previewActiveReplan(saved,state,selection,{now=Date.now(),route,env=process.env,fetcher=fetch,bufferMinutes=5}={}){
 const q=prepareReplan(saved,state,selection,{now});
 const {working,manifest,policy,minActivityGap}=q;
 const {working:unused,...publicPlan}=q;
 // Missed fixed appointments are already impossible before travel;
 // stop instead of spending money routing through a hypothetical visit.
 const overdue=q.remaining.filter(a=>a.protected&&a.originalStart<q.departure);
 if(q.missing.length||overdue.length)return {...publicPlan,status:'active_day_replan_blocked',issues:overdue.map(a=>({code:'PROTECTED_APPOINTMENT_ALREADY_MISSED',activityId:a.id})),routePreview:null};
 const routePreview=await previewTransport(manifest,working,q.selection,policy,{now,route,env,fetcher,bufferMinutes,stopOnConflict:true,minActivityGap,allowEmptyReturn:true});
 const d=routePreview.days[0];
 // Even if no car leg was selected, a car at the current origin must
 // not be abandoned when the traveler returns to a different place.
 const selected=validateSelections(manifest,q.selection).selected,day=manifest.days[0];
 if(state.carState==='at_current'){
  let car=selected.get(day.startSlot);
  for(const l of d.legs)if(l.mode==='car')car=selected.get(l.to);
  if(car!==selected.get(day.endSlot)&&!d.issues.some(i=>i.code==='CAR_NOT_RETURNED'))d.issues.push({code:'CAR_NOT_RETURNED'});
 }
 if(d.issues.length)d.status='blocked';
 const changes=d.activities.filter(a=>a.proposedStart!==null&&a.proposedStart!==undefined&&a.proposedStart!==a.start).map(a=>({id:a.id,originalStart:a.start,proposedStart:a.proposedStart,shiftMinutes:a.proposedStart-a.start}));
 return {...publicPlan,status:d.status==='blocked'?'active_day_replan_blocked':'active_day_replan_preview',routeRequestsAttempted:routePreview.routeRequestsAttempted,changes,issues:d.issues,routePreview:{...routePreview,summary:{daysFeasible:d.status==='blocked'?0:1,daysBlocked:d.status==='blocked'?1:0}},note:'معاينة لبقية اليوم من موقع أكدّه المستخدم. لا تعديل للحجوزات أو السجل الأصلي. لا ضمان للتوفر أو المسار أو السلامة؛ يجب إعادة التحقق قبل التنفيذ.'};
}
