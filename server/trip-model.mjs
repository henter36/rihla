import {enrichDayEvidence} from './day-evidence.mjs';
import {collectActivityCardEvidence,applyActivityCardEvidence} from './activity-card-evidence.mjs';
import {tripMetadata} from './trip-metadata.mjs';
// Versioned private-trip record and read model; extend, never replace the core.
import {createHash} from 'node:crypto';
import {validateLodgingPlan} from './lodging-plan.mjs';
export const TRIP_SCHEMA_VERSION=1;
const fail=code=>Object.assign(Error(code),{code});
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const str=(x,max=500)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const modes=['car','walk','transit','taxi'];
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const stable=(kind,...parts)=>kind+':'+createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const locked=a=>!!(a.fixed||a.completed||a.bookingKey);
const validDurationBasis=a=>a.durationBasis===undefined||(!a.bookingKey&&['published','model_estimate','traveler'].includes(a.durationBasis));
// Structural checks only: overlapping or infeasible legacy schedules must
// survive migration so assess() can report their conflicts.
export function validateCoreTrip(t){
 if(!obj(t)||!str(t.id)||!int(t.revision,1,Number.MAX_SAFE_INTEGER)||!Array.isArray(t.days)||t.days.length>45||!Array.isArray(t.routes)||t.routes.length>10000)throw fail('TRIP_RECORD_INVALID');
 if(t.destination!==undefined&&!str(t.destination,200)){
  throw fail('TRIP_DESTINATION_INVALID');
 }
 tripMetadata(t);
 const days=new Set(),activities=new Set();let previous='';
 for(const d of t.days){
  if(!obj(d)||!str(d.id)||days.has(d.id)||!date(d.date)||d.date<=previous||!str(d.zone)||!str(d.startPlace)||!str(d.endPlace)||!modes.includes(d.mode)||!int(d.start,0,1440)||!int(d.end,d.start,1440)||!Array.isArray(d.activities)||d.activities.length>Math.max(1000,d.end-d.start))throw fail('TRIP_DAY_INVALID');
  try{new Intl.DateTimeFormat('en',{timeZone:d.zone})}catch{throw fail('TRIP_ZONE_INVALID')}
  days.add(d.id);previous=d.date;
  for(const a of d.activities){
   if(!obj(a)||!str(a.id,2000)||activities.has(a.id)||!str(a.title)||!str(a.place)||!int(a.start,0,1440)||!int(a.duration,1,1440)||a.earliest!==undefined&&!int(a.earliest,0,1440)||a.latest!==undefined&&!int(a.latest,0,1440)||['fixed','completed'].some(k=>a[k]!==undefined&&typeof a[k]!=='boolean')||a.bookingKey!==undefined&&!str(a.bookingKey,2000)||a.bookingEvidence!==undefined&&!['user','provider'].includes(a.bookingEvidence)||a.provenance!==undefined&&a.provenance!=='user_added')throw fail('TRIP_ACTIVITY_INVALID');
   if(!validDurationBasis(a))throw fail('TRIP_ACTIVITY_INVALID');
   activities.add(a.id);
  }
  if(d.skippedActivities!==undefined){
   if(!Array.isArray(d.skippedActivities)||d.skippedActivities.length>1000){
    throw fail('TRIP_SKIPPED_INVALID');
   }
   for(const s of d.skippedActivities){
    const a=s?.activity;
    if(!obj(a)||!str(a.id,2000)||activities.has(a.id)||!str(a.title)||!str(a.place)||locked(a)||!int(a.start,0,1439)||!int(a.duration,1,1440)||s.provenance!=='user_approved_skip'||!validDurationBasis(a)){
     throw fail('TRIP_SKIPPED_INVALID');
    }
    activities.add(a.id);
   }
  }
  if(d.activeResume!==undefined){const r=d.activeResume,anchor=r?.afterActivityId===null?-1:d.activities.findIndex(a=>a.id===r?.afterActivityId);if(!obj(r)||!int(r.departure,d.start,d.end)||r.afterActivityId!==null&&anchor<0||d.activities.slice(0,anchor+1).some(a=>!a.completed)||d.activities.slice(anchor+1).some(a=>a.completed)||anchor>=0&&d.activities[anchor].start+d.activities[anchor].duration>r.departure||d.activities.slice(anchor+1).some(a=>a.start<r.departure))throw fail('TRIP_ACTIVE_RESUME_INVALID');}
 }
 for(const r of t.routes){
  if(!obj(r)||!str(r.from)||!str(r.to)||!modes.includes(r.mode)||!int(r.minutes,0,Number.MAX_SAFE_INTEGER)||!['verified','estimate'].includes(r.evidence)||r.dayId!==undefined&&!days.has(r.dayId)||r.departure!==undefined&&!int(r.departure,0,1440)||r.arrival!==undefined&&!int(r.arrival,0,1440))throw fail('TRIP_ROUTE_INVALID');
 }
 if(t.bookingHistory!==undefined){
  if(!Array.isArray(t.bookingHistory)||t.bookingHistory.length>500)throw fail('TRIP_BOOKING_HISTORY_INVALID');
  const latest=new Map(),signatures=new Set();
  for(const h of t.bookingHistory){
   if(!obj(h)||!str(h.bookingKey,2000)||!str(h.activityId,2000)||!['flight','hotel','car_rental','train','bus','restaurant','activity','other'].includes(h.serviceType)||!['confirmed','cancelled'].includes(h.status)||!str(h.sourceRef,250)||!/^[a-f0-9]{64}$/.test(h.signature??'')||signatures.has(h.signature)||!Number.isFinite(Date.parse(h.recordedAt))||h.evidence!=='user_reported'||h.linkedActivity!==undefined&&typeof h.linkedActivity!=='boolean')throw fail('TRIP_BOOKING_HISTORY_INVALID');
   const parts=bookingParts(h.bookingKey);
   if(!parts.serviceRef||h.status==='cancelled'&&h.service!==null||h.status==='confirmed'&&(!obj(h.service)||!days.has(h.service.dayId)||!str(h.service.title,200)||!str(h.service.place,300)||!int(h.service.start,0,1439)||!int(h.service.duration,1,1440)||h.service.start+h.service.duration>1440))throw fail('TRIP_BOOKING_HISTORY_INVALID');
   latest.set(h.bookingKey,h);signatures.add(h.signature);
  }
  for(const [key,h] of latest){
   const matches=t.days.flatMap(d=>d.activities.filter(a=>a.bookingKey===key).map(a=>({d,a})));
   if(h.status==='cancelled'){
    if(matches.length){
     throw fail('TRIP_BOOKING_HISTORY_INVALID');
    }
    continue;
   }
   const m=matches[0],v=h.service;
   if(matches.length!==1||m.a.id!==h.activityId||m.d.id!==v.dayId||m.a.title!==v.title||m.a.place!==v.place||m.a.start!==v.start||m.a.duration!==v.duration||m.a.fixed!==true)throw fail('TRIP_BOOKING_HISTORY_INVALID');
  }
 }
 validateLodgingPlan(t);
 return t;
}
function validateNotes(notes,t){
 if(!Array.isArray(notes)||notes.length>1000)throw fail('TRIP_NOTES_INVALID');
 const seen=new Set(),days=new Set(t.days.map(d=>d.id));
 for(const n of notes){
  if(!obj(n)||!str(n.id)||seen.has(n.id)||!days.has(n.dayId)||!str(n.text,2000)||n.minute!==null&&!int(n.minute,0,1439)||n.provenance!=='user')throw fail('TRIP_NOTES_INVALID');
  seen.add(n.id);
 }
 return notes;
}
function validateTransportChoices(choices,t){
 if(!Array.isArray(choices))throw fail('TRIP_TRANSPORT_CHOICES_INVALID');
 const ids=new Map();
 for(const d of t.days){
  const stops=['$start',...d.activities.map(a=>stable('activity',t.id,a.id)),'$end'];
  for(let i=1;i<stops.length;i++)ids.set(stable('transition',t.id,d.id,stops[i-1],stops[i]),d.id);
 }
 // Choices are bounded by the actual unique transitions of the validated trip,
 // not by the per-review provider budget. Partial edits retain unaffected days.
 if(choices.length>ids.size)throw fail('TRIP_TRANSPORT_CHOICES_INVALID');
 const seen=new Set();
 for(const c of choices){
  if(!obj(c)||Object.keys(c).some(k=>!['dayId','transitionId','mode'].includes(k))||ids.get(c.transitionId)!==c.dayId||!str(c.dayId)||seen.has(c.transitionId)||!['walk','transit'].includes(c.mode))throw fail('TRIP_TRANSPORT_CHOICES_INVALID');
  seen.add(c.transitionId);
 }
 return choices;
}
export function makeTripRecord(trip,notes=[],transportChoices=[]){
 validateCoreTrip(trip);validateNotes(notes,trip);validateTransportChoices(transportChoices,trip);
 return {schemaVersion:TRIP_SCHEMA_VERSION,kind:'private_trip',trip,notes,...(transportChoices.length?{transportChoices}:{})};
}
export function readTripRecord(raw){
 if(!obj(raw))throw fail('TRIP_RECORD_INVALID');
 if(Object.hasOwn(raw,'schemaVersion')){
  if(raw.schemaVersion!==TRIP_SCHEMA_VERSION||raw.kind!=='private_trip')throw fail('TRIP_SCHEMA_UNSUPPORTED');
  validateCoreTrip(raw.trip);validateNotes(raw.notes,raw.trip);validateTransportChoices(raw.transportChoices??[],raw.trip);return raw;
 }
 return makeTripRecord(raw);
}
export function appendTripNote(record,input,id){
 const r=readTripRecord(record),t=r.trip;
 if(!obj(input)||input.baseRevision!==t.revision)throw fail('TRIP_REVISION_CONFLICT');
 if(!str(id)||!str(input.dayId)||!t.days.some(d=>d.id===input.dayId)||!str(input.text,2000)||input.minute!==undefined&&input.minute!==null&&!int(input.minute,0,1439)||t.revision>=Number.MAX_SAFE_INTEGER)throw fail('TRIP_NOTE_INVALID');
 return makeTripRecord({...t,revision:t.revision+1},[...r.notes,{id,dayId:input.dayId,text:input.text,minute:input.minute??null,provenance:'user'}],r.transportChoices??[]);
}
function bookingParts(key){
 try{const a=JSON.parse(key);if(Array.isArray(a)&&[2,3].includes(a.length)&&a.every(x=>str(x,1000)))return {provider:a[0],reference:a[1],...(a.length===3?{serviceRef:a[2]}:{})}}catch{}
 return {provider:null,reference:null};
}
// Stable IDs are scoped to a trip, not positions, display labels or times.
// A transition is an adjacency relation, not a provider route confirmation.
export function projectTrip(raw,options={}){
 const records=options.evidenceRecords??[];
 if(!Array.isArray(records)||records.length>100)throw fail('TRIP_EVIDENCE_INVALID');
 return project(raw,options);
}
// Only the server-owned, short-lived generation draft can accumulate reviewed
// records through focused searches. Do not apply the generic import limit to
// that accumulated pool, and retain all candidate identities and references.
export function projectGenerationTrip(trip,evidenceRecords){
 return project(trip,{research:true,evidenceRecords});
}
function sourceRefs(t,e,sources){
 const refs=[];
 for(const f of (Array.isArray(e.fields)?e.fields:[]).slice(0,100)){
  if(!obj(f)||!str(f.url,2000)||!str(f.field,100))continue;
  let u;try{u=new URL(f.url)}catch{continue}
  if(u.protocol!=='https:'||u.username||u.password)continue;
  const id=stable('source',t.id,e.id,f.url,f.field,f.value??null,f.sha256??null,f.page??null);
  if(!sources.has(id))sources.set(id,{id,activityId:e.id,url:f.url,field:f.field,value:f.value??null,retrievedAt:typeof f.retrievedAt==='string'?f.retrievedAt:null,sourcePeriodYear:f.sourcePeriodYear??null,status:'source_observation_unconfirmed',authority:'not_established'});
  if(!refs.includes(id))refs.push(id);
 }
 return refs;
}
function projectEvidence(t,evidenceRecords){
 const evidence=new Map(),sources=new Map(),candidates=[];
 for(const e of evidenceRecords){
  if(!obj(e)||!str(e.id)||evidence.has(e.id)||!str(e.name)||!str(e.place))throw fail('TRIP_EVIDENCE_INVALID');
  const refs=sourceRefs(t,e,sources);
  evidence.set(e.id,{name:e.name,place:e.place,refs});
  candidates.push({id:stable('candidate',t.id,e.id),activityId:e.id,name:e.name,place:e.place,status:e.status==='tentative_review_window'?'tentative_review_window':'pending',sourceIds:refs,availabilityConfirmed:false});
 }
 return {evidence,sources,candidates};
}
function project(raw,{research=false,evidenceRecords=[],reviewedBookingPolicies=[],routeObservations=[],walkBudgetKm=null,now=Date.now()}={}){
 const r=readTripRecord(raw),t=r.trip,bookings=new Map(),selectedModes=new Map((r.transportChoices??[]).map(c=>[c.transitionId,c.mode]));
 if(!Array.isArray(evidenceRecords))throw fail('TRIP_EVIDENCE_INVALID');
 const history=t.bookingHistory??[],latestBookings=new Map(history.map(h=>[h.bookingKey,h]));
 const {evidence,sources,candidates}=projectEvidence(t,evidenceRecords);
 const days=t.days.map(d=>{
  const items=[];let previous={id:'$start',place:d.startPlace,finish:d.start};const resume=d.activeResume,anchor=resume?.afterActivityId===null?'$start':resume?stable('activity',t.id,resume.afterActivityId):null;let past=!!resume&&anchor!=='$start';
  function transition(next){
   const routeIds=t.routes.flatMap(route=>{
    if(route.from!==previous.place||route.to!==next.place||route.mode!==d.mode||route.dayId!==undefined&&route.dayId!==d.id)return [];
    return [stable('legacy-route',t.id,route.from,route.to,route.mode,route.dayId??null,route.departure??null,route.arrival??null,route.minutes,route.evidence)];
   });
   const transitionId=stable('transition',t.id,d.id,previous.id,next.id),isResume=!!resume&&previous.id===anchor;if(isResume)past=false;
   items.push({id:transitionId,kind:'transition',fromItemId:previous.id,toItemId:next.id,from:isResume?'نقطة الانطلاق الحالية (غير محفوظة)':previous.place,to:next.place,mode:selectedModes.get(transitionId)??d.mode,modeUserSelected:selectedModes.has(transitionId),earliestDeparture:isResume?resume.departure:previous.finish,arrivalDeadline:next.start,status:past?'historical_transition_not_rechecked':isResume?'current_origin_reconfirmation_required':previous.place===next.place?'same_label_identity_unchecked':'route_review_required',legacyRouteIds:isResume||past?[]:[...new Set(routeIds)],sourceIds:[],verified:false});
  }
  for(const a of d.activities){
   const id=stable('activity',t.id,a.id);
   transition({id,place:a.place,start:a.start});
   let bookingId=null,serviceId=null;
   if(a.bookingKey){
    const parts=bookingParts(a.bookingKey),h=latestBookings.get(a.bookingKey);
    bookingId=stable('booking',t.id,parts.serviceRef?JSON.stringify([parts.provider,parts.reference]):a.bookingKey);
    serviceId=stable('service',t.id,a.id);
    if(!bookings.has(bookingId))bookings.set(bookingId,{id:bookingId,provider:parts.provider,reference:parts.reference,status:'imported_confirmation',services:[],sourceIds:[]});
    bookings.get(bookingId).services.push({id:serviceId,activityId:a.id,dayId:d.id,evidence:a.bookingEvidence==='provider'?'legacy_provider_reported':'user_reported',status:'imported_confirmation',sourceIds:[],...(h?{serviceRef:parts.serviceRef,serviceType:h.serviceType,sourceRef:h.sourceRef,recordedAt:h.recordedAt}:{})});
   }
   const e=evidence.get(a.id),sourceIds=e&&e.name===a.title&&e.place===a.place?e.refs:[];
   items.push({id,kind:a.bookingKey?'booking':'activity',activityId:a.id,title:a.title,place:a.place,start:a.start,duration:a.duration,...(a.durationBasis===undefined?{}:{durationBasis:a.durationBasis}),earliest:a.earliest??null,latest:a.latest??null,protected:locked(a),completed:!!a.completed,fixed:!!a.fixed,bookingId,serviceId,sourceIds,status:a.bookingKey?'imported_confirmation':a.completed?'completed':a.provenance==='user_added'?'user_added_unverified':research?'tentative_research_visit':'manual_visit',provenance:a.provenance??null,availabilityConfirmed:false});
   previous={id,place:a.place,finish:a.start+a.duration};
  }
  transition({id:'$end',place:d.endPlace,start:d.end});
  for(const n of r.notes.filter(n=>n.dayId===d.id))items.push({id:n.id,kind:'note',text:n.text,minute:n.minute,sourceIds:[],provenance:'user'});
  return {id:d.id,date:d.date,zone:d.zone,start:d.start,end:d.end,startPlace:d.startPlace,endPlace:d.endPlace,mode:d.mode,items,...(resume?{activeResume:{departure:resume.departure,afterActivityId:resume.afterActivityId,originStored:false}}:{}),...(d.skippedActivities?.length?{skippedActivities:d.skippedActivities}: {})};
 });
 for(const [key,h] of latestBookings){
  if(h.status!=='cancelled')continue;
  const p=bookingParts(key),id=stable('booking',t.id,JSON.stringify([p.provider,p.reference]));
  if(!bookings.has(id))bookings.set(id,{id,provider:p.provider,reference:p.reference,status:'cancelled_reported',services:[],sourceIds:[]});
  bookings.get(id).services.push({id:stable('service',t.id,h.activityId),activityId:h.activityId,dayId:null,serviceRef:p.serviceRef,serviceType:h.serviceType,status:'cancelled_reported',evidence:'user_reported',sourceRef:h.sourceRef,recordedAt:h.recordedAt,sourceIds:[]});
 }
 const result={schemaVersion:TRIP_SCHEMA_VERSION,kind:research?'research_draft':'private_trip',id:t.id,revision:t.revision,days,bookings:[...bookings.values()],...(t.lodgingPlan?{lodgingPlan:t.lodgingPlan}:{}),...(history.length?{bookingHistory:history}:{}),sources:[...sources.values()],candidates,legacyRoutes:t.routes.map(route=>({id:stable('legacy-route',t.id,route.from,route.to,route.mode,route.dayId??null,route.departure??null,route.arrival??null,route.minutes,route.evidence),...route,modelStatus:'legacy_route_requires_review'})),canApprove:false,note:'عرض موحد للبيانات؛ لا يمنح اعتمادًا جديدًا للمسار أو تأكيدًا للتشغيل. الأزمنة دقائق محلية في منطقة اليوم. القالب القابل لإعادة الاستخدام ليس رحلة خاصة.'};
 const enriched=enrichDayEvidence(result,t,{reviewedBookingPolicies,routeObservations,walkBudgetKm,now});
 return applyActivityCardEvidence(enriched,t,research?collectActivityCardEvidence(t,evidenceRecords):r.cardEvidence??[]);
}
export function projectResearchDraft(saved){
 const t=saved?.result?.preview?.trip,records=saved?.result?.activities;
 if(!t||!Array.isArray(records)||t.days?.some(d=>d.activities?.some(a=>a.bookingKey||a.completed))||t.routes?.length)throw fail('RESEARCH_MODEL_INVALID');
 return projectTrip(makeTripRecord(t),{research:true,evidenceRecords:records});
}
