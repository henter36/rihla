import {candidateBudget} from './research-model-budget.mjs';
import {tripMetadata} from './trip-metadata.mjs';
// Deterministic private itinerary assembly. Source candidates are not confirmed.
import {randomUUID} from 'node:crypto';
import {research,integer,str,obj} from './validate.mjs';
import {planningInput} from './research-plan.mjs';
import {activityPolicy} from './research-activity-preferences.mjs';
import {scheduleFlexibleCards} from './research-scheduling.mjs';
import {geographicPoints,geographySummary} from './research-geography.mjs';
import {localInstant} from './research-transport.mjs';
import {projectGenerationTrip} from './trip-model.mjs';
import {assess} from '../core/dist/engine.js';
import {initialActivityDurationBasis} from './generation-duration-basis.mjs';
import {generationScheduleGate} from './generation-schedule-gate.mjs';
const fail=code=>Object.assign(Error(code),{code});
const only=(x,keys)=>obj(x)&&Object.keys(x).every(k=>keys.includes(k));
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const minute=x=>typeof x==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(x)?Number(x.slice(0,2))*60+Number(x.slice(3)):null;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
export const GENERATION_LIMITS=Object.freeze({days:14,candidates:18,transferReserveMinutes:30,restMinutes:15,maxDrafts:20,ttlMinutes:30});
// One source of planning reserves for availability, allocation and display.
export function generationReserves(preferences){
 const reserve=GENERATION_LIMITS.transferReserveMinutes,rest=Math.max(GENERATION_LIMITS.restMinutes,preferences?.minGapMinutes??0);
 return {reserve,rest,gap:reserve+rest};
}
export function normalizeGeneration(raw,{now=Date.now()}={}){
 if(!only(raw,['requestId','destination','destinationCity','destinationCountry','travelers','startDate','endDate','planning','activityPreferences','fixedAppointments','consent'])||!uuid(raw.requestId)||raw.consent!==true||!only(raw.planning,['basePlace','zone','mode','start','end'])||!['walk','transit'].includes(raw.planning.mode)||!Array.isArray(raw.fixedAppointments??[]))throw fail('GENERATION_INPUT_INVALID');
 const r=research({destination:raw.destination,startDate:raw.startDate,endDate:raw.endDate,preferences:'تجارب محلية متنوعة',activityPreferences:raw.activityPreferences});
 const p=planningInput(raw.planning);
 if(/[\x00-\x1f\x7f]/.test(p.basePlace))throw fail('GENERATION_INPUT_INVALID');
 p.basePlace=p.basePlace.trim();
 if(p.end>1439||p.end-p.start<120||Date.parse(r.endDate)-Date.parse(r.startDate)>(GENERATION_LIMITS.days-1)*86400000)throw fail('GENERATION_WINDOW_INVALID');
 const days=Array.from({length:1+(Date.parse(r.endDate)-Date.parse(r.startDate))/86400000},(_,i)=>{
  const d=new Date(Date.parse(r.startDate)+i*86400000).toISOString().slice(0,10);
  const start=Date.parse(localInstant(d,p.start,p.zone)),end=Date.parse(localInstant(d,p.end,p.zone));
  if(start<=now||end-start!==(p.end-p.start)*60000)throw fail('GENERATION_DATE_OR_ZONE_INVALID');
  return {id:'d'+(i+1),date:d,zone:p.zone,startPlace:p.basePlace,endPlace:p.basePlace,start:p.start,end:p.end,mode:p.mode,activities:[]};
 });
 for(const [i,a] of (raw.fixedAppointments??[]).entries()){
  if(!only(a,['date','title','place','start','duration'])||!date(a.date)||!str(a.title,200)||!str(a.place,300)||!integer(a.start,0,1439)||!integer(a.duration,1,1440))throw fail('GENERATION_APPOINTMENT_INVALID');
  const d=days.find(x=>x.date===a.date);
  if(!d||a.start<d.start||a.start+a.duration>d.end||d.activities.some(x=>a.start<x.start+x.duration&&a.start+a.duration>x.start))throw fail('GENERATION_APPOINTMENT_CONFLICT');
  d.activities.push({id:'user-fixed-'+(i+1),title:a.title,place:a.place,start:a.start,duration:a.duration,earliest:a.start,latest:a.start+a.duration,fixed:true});
 }
 days.forEach(d=>d.activities.sort((a,b)=>a.start-b.start));
 // Fixed details and actual base are private. Discovery receives a generic
 // planning base; the final schedule is assembled from the real base locally.
 const discoveryInput={...r,planning:{...p,basePlace:'مركز الوجهة'}};
 return {requestId:raw.requestId,discoveryInput,days,preferences:r.activityPreferences??null,metadata:tripMetadata(raw,{errorCode:'GENERATION_METADATA_INVALID'})};
}
const identity=(name,place)=>JSON.stringify([name,place].map(s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase()));
function validatedRecords(result,modelBudgetProfile){
 const records=result?.activities;
 if(!Array.isArray(records)||records.length>candidateBudget(modelBudgetProfile).total||new Set(records.map(c=>c.id)).size!==records.length||records.some(c=>!str(c.id,100)||!str(c.name,500)||!str(c.place,500)||c.id.startsWith('user-fixed-')))throw fail('GENERATION_EVIDENCE_INVALID');
 return records;
}
function reviewedWindows(c,days){
 const windows={};
  for(const d of days){
   const w=c.planningWindows?.[d.date],lo=minute(w?.start),hi=minute(w?.end);
   if(lo!==null&&hi!==null&&hi>lo&&c.sourceReview?.eligibleDates?.includes(d.date)&&!c.sourceReview?.excludedDates?.includes(d.date))windows[d.date]={start:w.start,end:w.end};
  }
 return windows;
}
function prepareCandidates(result,days,modelBudgetProfile){
 const records=validatedRecords(result,modelBudgetProfile);
 const scheduledResearch=result?.preview?.trip?.days??[];
 const fixedCandidates=scheduledResearch.flatMap(d=>(d.activities??[]).filter(a=>a.fixed).map(a=>({date:d.date,a})));
 const cards=[],fixed=[],withheld=[];
 const usedNames=new Set(days.flatMap(d=>d.activities.map(a=>identity(a.title,a.place))));
 for(const c of records){
  const reject=reason=>withheld.push({activityId:c.id,reason});
  if(c.status!=='tentative_review_window'||c.issues?.length||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length){reject(c.issues?.[0]??'REVIEWED_WINDOW_REQUIRED');continue}
  if(usedNames.has(identity(c.name,c.place))){reject('DUPLICATE_IDENTITY_REVIEW');continue}
  const matched=fixedCandidates.find(x=>x.a.id===c.id&&x.a.title===c.name&&x.a.place===c.place);
  if(matched&&integer(matched.a.start,0,1439)&&integer(matched.a.duration,1,1440)&&c.sourceReview?.eligibleDates?.includes(matched.date)&&!c.sourceReview?.excludedDates?.includes(matched.date)){
   fixed.push({c,...matched});continue;
  }
  const duration=c.planningVisitMinutes,windows=reviewedWindows(c,days);
  const dates=Object.keys(windows);
  if(!integer(duration,1,1440)||!dates.length){reject('DATE_OR_DURATION_UNCONFIRMED');continue}
  cards.push({id:c.id,name:c.name,place:c.place,sourceReview:c.sourceReview,fields:c.fields,durationMinutes:duration,calendar:{type:'range',eligibleDates:dates,dateWindows:windows,openingStart:windows[dates[0]].start,openingEnd:windows[dates[0]].end,visitMinutes:duration,exceptionCheckPending:false,warnings:[]}});
 }
 return {records,cards,fixed,withheld,usedNames};
}
function attachDurationBasis(days,records,input,verificationContext){
 const byId=new Map(records.map(c=>[c.id,c]));
 for(const day of days){
  const travelerAppointments=input.days.find(d=>d.id===day.id)?.activities??[];
  for(const stop of day.activities){
   const basis=initialActivityDurationBasis(stop,day,{record:byId.get(stop.id),travelerAppointments,verificationContext});
   if(basis)stop.durationBasis=basis;
  }
 }
}
export function assembleItinerary(input,result,{id=randomUUID(),modelBudgetProfile='legacy',modelScheduleHints,includeDurationBasis=false}={}){
 const days=structuredClone(input.days),prefs=input.preferences;
 // Legacy queued requests may contain surrounding spaces; normalize both endpoints together.
 for(const day of days){
  day.startPlace=day.startPlace.trim();day.endPlace=day.endPlace.trim();
 }
 const {reserve,gap}=generationReserves(prefs);
 const {records,cards,fixed,withheld,usedNames}=prepareCandidates(result,days,modelBudgetProfile);
 // Never count unknown admission or child suitability as zero/confirmed.
 const policy=activityPolicy([...cards,...fixed.map(x=>({id:x.c.id,name:x.c.name,place:x.c.place,durationMinutes:x.a.duration}))],prefs);
 const slots=days.map(d=>({...d,start:d.start+reserve,end:d.end-reserve}));
 for(const {c,date,a} of fixed.sort((a,b)=>a.date.localeCompare(b.date)||a.a.start-b.a.start)){
  const d=slots.find(x=>x.date===date),decision=policy?.decisions.get(c.id),reason=policy?.dayReason(d??{activities:[]},c,a);
  if(!d||usedNames.has(identity(c.name,c.place))||decision&&!decision.eligible||reason||a.start<d.start||a.start+a.duration>d.end||d.activities.some(x=>a.start<x.start+x.duration+gap&&a.start+a.duration+gap>x.start)){
   withheld.push({activityId:c.id,reason:decision&&!decision.eligible?decision.reasons[0]:reason??'FIXED_WINDOW_OR_TRANSFER_RESERVE_CONFLICT'});continue;
  }
  d.activities.push({...a,fixed:true});d.activities.sort((a,b)=>a.start-b.start);usedNames.add(identity(c.name,c.place));
 }
 const allocation=scheduleFlexibleCards(cards,slots,{gapMinutes:gap,policy,identityKey:identity,usedIdentities:usedNames,geographicHints:geographicPoints(records),modelScheduleHints,measureModelTiming:modelScheduleHints!==undefined,fallbackReason:()=> 'NO_SLOT_WITH_TRANSFER_AND_REST_RESERVE'});
 withheld.push(...allocation.withheld.map(w=>({activityId:w.id,reason:w.reason})));
 if(includeDurationBasis)attachDurationBasis(days,records,input,result.verificationContext);
 const trip={id,revision:1,days,routes:[],destination:input.discoveryInput.destination.trim(),...input.metadata};
 // The traveler explicitly supplied the overnight base; do not ask twice.
 // A single-day outing has no implied overnight stay or hotel reservation.
 const place=days[0].startPlace;
 // Legacy inputs with embedded control characters retain the prior schedule behavior,
 // but cannot be represented as a valid lodging plan. No fabricated replacement.
 if(days.length>1&&!/[\x00-\x1f\x7f]/.test(place)){
  const name=place.slice(0,200).replace(/[\uD800-\uDBFF]$/u,'').trim();
  trip.lodgingPlan={status:'user_planned',stays:[{id:'initial-base',name,place,checkInDate:days[0].date,checkOutDate:days.at(-1).date,checkInMinute:null,checkOutMinute:null}]};
 }
 return {...summarizeItinerary(trip,records,prefs,withheld),allocationStrategy:allocation.strategy,...(allocation.timingComparison?{initialModelTimingAudit:allocation.timingComparison}:{})};
}
export function summarizeItinerary(trip,records,prefs,withheld=[]){
 const days=trip.days,{reserve,rest}=generationReserves(prefs),model=projectGenerationTrip(trip,records);
 const gate=generationScheduleGate(trip,records);
 const issues=[...assess(trip).filter(i=>i.code!=='ROUTE_UNVERIFIED'),...gate.issues];
 const daySummaries=days.map(d=>{
  const count=d.activities.length,empty=count===0,transitions=model.days.find(x=>x.id===d.id).items.filter(i=>i.kind==='transition');
  const timeline=transitions.map((t,i)=>({transitionId:t.id,from:t.from,to:t.to,suggestedMode:d.mode,earliestDeparture:t.earliestDeparture,arrivalDeadline:t.arrivalDeadline,allocatedMinutes:t.arrivalDeadline-t.earliestDeparture,planningReserveMinutes:reserve,restReserveMinutes:i>0&&i<count?rest:0,status:'unverified_transfer_reserve',verified:false}));
  // Insufficient reserve is a warning, not a reason to move the user's
  // appointment. The route-review gate must test actual travel.
  if(timeline.some(t=>t.allocatedMinutes<t.planningReserveMinutes+t.restReserveMinutes))issues.push({day:d.id,code:'TRANSFER_OR_REST_RESERVE_SHORT',blocking:false,message:'الوقت الاحتياطي أقل من الافتراض؛ يلزم فحص المسار دون تحريك الموعد الثابت'});
  if(empty)issues.push({day:d.id,code:'NO_SCHEDULABLE_ACTIVITY',blocking:true,message:'لا توجد أنشطة ذات نافذة مراجعة مناسبة؛ اليوم غير مكتمل'});
  if(prefs?.maxDailyActivities!==null&&prefs?.maxDailyActivities!==undefined&&count>prefs.maxDailyActivities||prefs?.maxDailyVisitMinutes!=null&&d.activities.reduce((n,a)=>n+a.duration,0)>prefs.maxDailyVisitMinutes)issues.push({day:d.id,code:'USER_FIXED_PREFERENCE_CONFLICT',blocking:true,message:'المواعيد الثابتة تتجاوز قيد اليوم؛ لم يتم حذفها'});
  return {dayId:d.id,date:d.date,activityCount:count,empty,timeline};
 });
 // Never expose raw provider journals or claim these source observations
 // establish actual opening, availability, costs or booking requirements.
 const scheduled=days.flatMap(d=>d.activities).length;
 return {status:'itinerary_draft',trip,model,daySummaries,issues,withheld,geography:geographySummary(days,geographicPoints(records)),coverage:{totalDays:days.length,daysWithActivities:daySummaries.filter(d=>!d.empty).length,scheduledActivities:scheduled},cost:{admission:null,transport:null,total:null,currency:null,status:'unknown_requires_current_evidence'},routeReviewAvailable:!issues.some(i=>i.blocking),canApprove:false,bookingExecuted:false,note:'هذا برنامج مقترح. لم تُجرَ أي حجوزات، والأسعار والتوفر غير مؤكّدين.'};
}
