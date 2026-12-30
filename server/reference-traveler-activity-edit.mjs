// Native private itinerary: structural edits are overlays on a stable slot.
// An alternative is a model-provided idea from the same day, not a new search.
import {projectTravelerAnswer,travelerEntryRange,travelerExplicitInstant} from './reference-traveler-answer-projection.mjs';
import {localInstant} from './research-transport.mjs';
import {fail,jsonHash,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('REFERENCE_EDIT_INVALID');
const conflict=()=>fail('REFERENCE_EDIT_WINDOW_CONFLICT');
const protectedEdit=()=>fail('REFERENCE_EDIT_PROTECTED');
const kinds=new Set(['remove_activity','replace_activity']);
const nonempty=v=>typeof v==='string'&&Boolean(v.trim());
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const isActivityEdit=value=>kinds.has(value?.kind);
function fields(value){
 const keys=['baseRevision','kind','activityId'];
 if(value.kind==='replace_activity')keys.push('optionId');
 return keys;
}
function validFields(value){
 return nonempty(value.activityId)&&(value.kind!=='replace_activity'||nonempty(value.optionId));
}
export function isActivityEditRecord(edit,index){
 return isActivityEdit(edit)&&exact(edit,[...fields(edit),'previewFingerprint'])&&edit.baseRevision===index+2&&
  validFields(edit)&&digest(edit.previewFingerprint);
}
export function activityEditCommand(value){
 if(!isActivityEdit(value))throw invalid();
 const keys=['tripId',...fields(value)];
 if(!exact(value,keys)||!uuid(value.tripId)||!Number.isSafeInteger(value.baseRevision)||
  value.baseRevision<2||!Number.isSafeInteger(value.baseRevision+1)||!validFields(value))throw invalid();
 return Object.fromEntries(keys.map(k=>[k,value[k]]));
}
export function activityTarget(projected,id){
 const matches=projected.view.days.flatMap((day,i)=>day.schedule.map((entry,j)=>({day,entry,i,j})).filter(item=>item.entry.id===id));
 if(matches.length!==1||matches[0].entry.kind!=='activity')throw invalid();
 return matches[0];
}
const normalize=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():null;
const equal=(a,b)=>Boolean(normalize(a)&&normalize(a)===normalize(b));
const minute=v=>typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3)):null;
const literalInstant=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
export function isProtectedActivity(day,entry,context,start){
 return (context.ownedAppointments??[]).some(a=>a.date===day.date&&
  (equal(a.title,entry.title)||(equal(a.place,entry.place?.name)&&a.start===start)));
}
function localDateTime(at,zone){
 try{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
  return {date:parts.year+'-'+parts.month+'-'+parts.day,start:Number(parts.hour)*60+Number(parts.minute)};
 }catch{return null}
}
function protectedStructural(day,entry,context){
 if(isProtectedActivity(day,entry,context,minute(entry.start)))return true;
 const at=literalInstant(entry.start);
 return (context.ownedAppointments??[]).some(a=>{
  const samePlace=equal(a.place,entry.place?.name);
  if(!day.date&&samePlace&&equal(a.title,entry.title))return true;
  const local=at===null||!a.zone?null:localDateTime(at,a.zone);
  if(local&&local.date===a.date&&(equal(a.title,entry.title)||(samePlace&&local.start===a.start)))return true;
  if(!samePlace||local)return false;
  // Same known date and place, but an uncomparable time must not delete
  // a potentially protected appointment.
  return a.date===day.date&&minute(entry.start)===null;
 });
}
function point(day,value){
 const at=literalInstant(value);
 if(at!==null)return {at,basis:'absolute'};
 const local=minute(value);
 if(local===null)return null;
 if(!day.date||!day.zone)return {at:local,basis:'local'};
 try{
  const timestamp=Date.parse(localInstant(day.date,local,day.zone));
  return Number.isFinite(timestamp)?{at:timestamp,basis:'absolute'}:null;
 }catch{return null}
}
const after=(a,b)=>Boolean(a&&b&&a.basis===b.basis&&a.at>b.at);
function knownOrder(day,index,idea){
 const start=point(day,idea.start),end=point(day,idea.end);
 if(after(start,end))throw conflict();
 for(const [i,entry] of day.schedule.entries()){
  if(i===index)continue;
  const a=point(day,entry.start),b=point(day,entry.end);
  if(i<index&&(after(b??a,start??end)||after(a,end)))throw conflict();
  if(i>index&&(after(end??start,a??b)||after(start,b)))throw conflict();
 }
}
function absoluteDayPoint(day,value){
 const p=point(day,value);
 return p?.basis==='absolute'?p.at:null;
}
function certainWindow(day,entry){
 // The projection already distinguishes valid instants from unresolved
 // timestamps. Do not promote a normalized invalid date into a conflict.
 const span=travelerEntryRange(day,entry);
 return span?.basis==='absolute'&&span.end>span.start?span:null;
}
// Local-clock entries on distinct dates in the same known zone cannot
// overlap. Explicit timestamps (including overnight travel) may do so.
function separateLocalDates(day,entry,otherDay,other){
 return day.date&&otherDay.date&&day.date!==otherDay.date&&day.zone&&day.zone===otherDay.zone&&
  [entry.start,entry.end,other.start,other.end].every(value=>minute(value)!==null);
}
export function reviewCrossDayPlacement(projected,day,entry){
 const target=certainWindow(day,entry);
 if(!target)return;
 for(const otherDay of projected.view.days){
  if(otherDay.id===day.id)continue;
  for(const other of otherDay.schedule){
   if(!['activity','transport'].includes(other.kind)||separateLocalDates(day,entry,otherDay,other))continue;
   const span=certainWindow(otherDay,other);
   if(span&&target.start<span.end&&target.end>span.start)throw conflict();
  }
 }
}
function validateDay(day,idea){
 for(const field of ['start','end']){
  const value=idea[field];
  const at=literalInstant(value);
  if(at===null||!day.zone||!day.date)continue;
  const local=localDateTime(at,day.zone);
  // A visit ending exactly at next midnight may be legitimate. Keep
  // that boundary, but don't move the visit to a different day.
  if(local&&local.date!==day.date){
   if(field==='end'&&local.start===0&&Date.parse(local.date)-Date.parse(day.date)===86400000)continue;
   throw conflict();
  }
 }
}
function withinTravel(start,end,departure,arrival){
 if(departure===null||arrival===null||arrival<=departure)return false;
 return (start!==null&&start>=departure&&start<arrival)||(end!==null&&end>departure&&end<=arrival)||
  (start!==null&&end!==null&&start<arrival&&end>departure);
}
function reviewTravelBounds(projected,day,idea,context){
 const start=absoluteDayPoint(day,idea.start),end=absoluteDayPoint(day,idea.end);
 const scenario=context.travelerScenario;
 const earliest=start??end,latest=end??start;
 if(earliest!==null&&scenario?.arrival&&earliest<Date.parse(scenario.arrival.earliest))throw conflict();
 if(latest!==null&&scenario?.departure&&latest>Date.parse(scenario.departure.latest))throw conflict();
 const segments=[projected.view.outbound,...projected.view.intercity,projected.view.return];
 for(const segment of segments){
  const departure=travelerExplicitInstant(segment?.selectedOption?.departure),arrival=travelerExplicitInstant(segment?.selectedOption?.arrival);
  if(withinTravel(start,end,departure,arrival))throw conflict();
  if(segment?.id==='outbound'&&equal(day.city,segment.to?.city)&&arrival!==null&&(start??end)!==null&&(start??end)<arrival)throw conflict();
  if(segment?.id==='return'&&equal(day.city,segment.from?.city)&&departure!==null&&(end??start)!==null&&(end??start)>departure)throw conflict();
 }
}
function appointmentBounds(appointment){
 const {date,zone,start,durationMinutes}=appointment;
 if(!date||!zone||!Number.isSafeInteger(start)||!Number.isSafeInteger(durationMinutes))return null;
 try{
  const finish=start+durationMinutes;
  const endDate=finish===1440?new Date(Date.parse(date)+86400000).toISOString().slice(0,10):date;
  const a=Date.parse(localInstant(date,start,zone));
  const b=Date.parse(localInstant(endDate,finish===1440?0:finish,zone));
  return Number.isFinite(a)&&Number.isFinite(b)&&b>a?{start:a,end:b}:null;
 }catch{return null}
}
export function reviewAppointmentPlacement(day,idea,context){
 const start=absoluteDayPoint(day,idea.start),end=absoluteDayPoint(day,idea.end);
 for(const appointment of context.ownedAppointments??[]){
  const span=appointmentBounds(appointment);
  if(span&&withinTravel(start,end,span.start,span.end))throw conflict();
 }
}
export function reviewActivityPlacement(projected,day,index,idea,context){
 validateDay(day,idea);
 knownOrder(day,index,idea);
 reviewTravelBounds(projected,day,idea,context);
 reviewAppointmentPlacement(day,idea,context);
}
function newFindings(before,after){
 const existing=new Set(before.map(f=>jsonHash(f)));
 return after.some(f=>!existing.has(jsonHash(f)));
}
export function deriveTravelerActivityEdit(projected,context,command){
 const {day,entry,j}=activityTarget(projected,command.activityId);
 if(protectedStructural(day,entry,context))throw protectedEdit();
 const change={kind:command.kind};
 if(command.kind==='replace_activity'){
  const idea=day.optionalIdeas.find(option=>option.id===command.optionId&&option.kind==='activity');
  if(!idea)throw invalid();
  // Preserve the idea's own supplied timing, including nulls. A chosen
  // alternative with unknown times is a draft, not a verified timetable.
  reviewActivityPlacement(projected,day,j,idea,context);
  change.optionId=idea.id;
 }
 const changed=projectTravelerAnswer(projected.original,context,projected.selections,{...projected.activityChanges,[entry.id]:change});
 if(newFindings(projected.review.conflicts,changed.review.conflicts)||
  newFindings(projected.review.unresolved,changed.review.unresolved.filter(f=>f.code.startsWith('APPOINTMENT_'))))throw conflict();
 const replacementEntry=changed.view.days.find(d=>d.id===day.id).schedule.find(e=>e.id===entry.id)??null;
 return {changed,previousEntry:entry,replacementEntry};
}
export function travelerActivityChoices(projected,context){
 const choices=[];
 for(const day of projected.view.days){
  const options=day.optionalIdeas.filter(idea=>idea.kind==='activity').map(idea=>idea.id);
  for(const entry of day.schedule){
   if(entry.kind==='activity'&&!protectedStructural(day,entry,context))choices.push({activityId:entry.id,canRemove:true,optionIds:options});
  }
 }
 return choices;
}
