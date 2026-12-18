// #643 internal read-only projection. The store verifies ownership, integrity
// and revision first. Only a trusted local reader supplies current appointment
// records and observed arrivals; the model never supplies either authority.
import {createHash} from 'node:crypto';
import {referenceDateCoverage} from './reference-partial-body.mjs';
import {validatePartialReferenceDraft} from './reference-partial-draft.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_PARTIAL_RECORD_INVALID'),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
const label=value=>typeof value==='string'&&value.trim().length>0;
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const modes=new Set(['walk','bike','car','transit','taxi','rail','flight','ferry','other',null]);
const factKeys=['date','zone','title','place','start','durationMinutes'];
const sameFacts=(a,b,keys=factKeys)=>keys.every(key=>a?.[key]===b?.[key]);
const pair=(from,to)=>JSON.stringify([from,to]);
const hidden=binding=>({binding,snapshot:null,inbound:null});
const protectedVisit=visit=>visit.kind==='protected';
function visitFact(day,visit){
 return {id:visit.protectedActivityId,date:day.date,zone:day.zone,title:visit.title,
  place:visit.place.name,start:visit.start,durationMinutes:visit.durationMinutes};
}
// Stored facts are used ONLY to revalidate structural integrity. They are not
// an authorization source and never supply a published protected snapshot.
export function validateStoredDisplayPlan(plan){
 if(!Array.isArray(plan?.days)||!plan.days.length){throw fail()}
 const ownedAppointments=plan.days.flatMap(day=>day.visits.filter(visit=>protectedVisit(visit)).map(visit=>visitFact(day,visit)));
 return validatePartialReferenceDraft(plan,{ownedAppointments,
  expectedDates:{startDate:plan.days[0].date,endDate:plan.days.at(-1).date}});
}
function appointmentIndex(appointments){
 const rows=new Map();
 for(const fact of appointments){
  if(!label(fact?.id)||rows.has(fact.id)){throw fail()}
  rows.set(fact.id,fact);
 }
 return rows;
}
function readLocal(reader,query){
 if(typeof reader!=='function'){return null}
 try{return reader(Object.freeze({...query}))}catch{return null}
}
function currentSnapshot({scope,day,visit,appointments,readAppointment}){
 const ref=visit.protectedActivityId,localId=visit.id;
 const answer=readLocal(readAppointment,{...scope,ref,localId});
 if(answer?.binding==='withdrawn'||answer?.binding==='changed'){return hidden(answer.binding)}
 if(answer?.binding!=='current'){return hidden('mismatch')}
 const fact=answer.record,owned=appointments.get(ref);
 if(!owned||fact?.id!==ref||!integer(fact.revision,1,Number.MAX_SAFE_INTEGER)||!sameFacts(fact,owned)){
  return hidden('mismatch');
 }
 const original=visitFact(day,visit);
 if(!sameFacts(fact,original,['date','zone','place','start','durationMinutes'])){return hidden('changed')}
 if(!label(fact.title)){return hidden('mismatch')}
 return {binding:'current',snapshot:{ref,localId,revision:fact.revision,date:fact.date,zone:fact.zone,
  title:fact.title,place:fact.place,start:fact.start,durationMinutes:fact.durationMinutes,
  titleFromRecord:fact.title!==visit.title},inbound:null};
}
function boundSnapshot(args,bound){
 const slot=currentSnapshot(args);
 if(slot.binding!=='current'){return slot}
 const revision=bound.get(args.visit.id);
 // Title-only replacement can be shown from the current authorized record.
 // It is not authorization to save a changed context/record.
 if(revision!==slot.snapshot.revision&&!slot.snapshot.titleFromRecord){return hidden('changed')}
 if(revision==null){return hidden('mismatch')}
 return slot;
}
// Pin only the trusted revision for each protected position at publication.
export function bindDisplayAppointments({scope,plan,context,readAppointment}){
 const appointments=appointmentIndex(context.ownedAppointments);
 return plan.days.flatMap(day=>day.visits.filter(visit=>protectedVisit(visit)).map(visit=>{
  const slot=currentSnapshot({scope,day,visit,appointments,readAppointment});
  return [visit.id,slot.snapshot?.revision??null];
 }));
}
function fallbackLeg(leg,anchors){
 const base={...anchors,departAt:null,arriveAt:null};
 if(leg!=null&&leg.status!=='unverified'&&integer(leg.durationMinutes,1,1440)&&leg.duration?.basis!=='unknown'){
  return {...base,status:'estimated',mode:modes.has(leg.mode)?leg.mode:null,durationMinutes:leg.durationMinutes};
 }
 return {...base,status:'unknown',mode:null,durationMinutes:null};
}
function matchesEvidence(evidence,query){
 return evidence!=null&&Object.keys(query).every(key=>evidence[key]===query[key]);
}
function validTime(value,at){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)){return false}
 const civil=value.slice(0,10),midnight=Date.parse(civil),instant=Date.parse(value);
 return Number.isFinite(midnight)&&new Date(midnight).toISOString().slice(0,10)===civil&&Number.isFinite(instant)&&instant<=at;
}
function observedLeg(e,anchors,nextStart,at){
 if(!modes.has(e.mode)){return null}
 const base={...anchors,mode:e.mode,departAt:null};
 if(e.kind==='estimate'&&integer(e.durationMinutes,1,1440)){
  return {...base,status:'estimated',durationMinutes:e.durationMinutes,arriveAt:null};
 }
 if(e.kind!=='arrival'||!integer(e.arriveAt,0,1439)||!validTime(e.checkedAt,at)||!label(e.evidenceRef)||
  !(e.durationMinutes===null||integer(e.durationMinutes,0,1440))){return null}
 return {...base,status:e.arriveAt>nextStart?'conflict':'verified',durationMinutes:e.durationMinutes,
  arriveAt:e.arriveAt,checkedAt:e.checkedAt,evidenceRef:e.evidenceRef};
}
function projectLeg({scope,day,from,to,leg,readEvidence,at}){
 const id=leg?.id??'gap-'+createHash('sha256').update(JSON.stringify([day.id,from.id,to.id])).digest('hex');
 const anchors={id,fromId:from.id,toId:to.id};
 const query={...scope,legId:id,fromId:from.id,toId:to.id,date:day.date,zone:day.zone};
 const evidence=readLocal(readEvidence,query);
 if(matchesEvidence(evidence,query)){
  const observed=observedLeg(evidence,anchors,to.start,at);
  if(observed){return observed}
 }
 return fallbackLeg(leg,anchors);
}
function entryFor(visit,day,settings){
 if(!protectedVisit(visit)){
  return {kind:'tentative',id:visit.id,title:visit.title,start:visit.start,durationMinutes:visit.durationMinutes};
 }
 return {kind:'protected',slot:boundSnapshot({...settings,day,visit},settings.bound)};
}
function anchor(entry){
 if(entry.kind==='tentative'){return {id:entry.id,start:entry.start}}
 const snapshot=entry.slot.snapshot;
 return snapshot?{id:snapshot.localId,start:snapshot.start}:null;
}
function presentDay(day,settings){
 const entries=day.visits.map(visit=>entryFor(visit,day,settings));
 const existing=new Map(day.legs.map(leg=>[pair(leg.fromId,leg.toId),leg]));
 const legs=[];
 for(let i=1;i<entries.length;i++){
  const from=anchor(entries[i-1]),to=anchor(entries[i]);
  if(!from||!to){continue}
  const leg=projectLeg({...settings,day,from,to,leg:existing.get(pair(from.id,to.id))});
  if(entries[i].kind==='protected'){entries[i].slot.inbound=leg}
  else{legs.push(leg)}
 }
 return {date:day.date,coverage:'present',dayId:day.id,zone:day.zone,entries,legs};
}
function displayDays(plan,settings){
 const {expectedDates}=settings.context;
 const coverage=referenceDateCoverage(plan.days,expectedDates);
 if(coverage.status==='invalid'){throw fail()}
 const dates=[...plan.days.map(day=>day.date),...coverage.missingDates].sort((a,b)=>a.localeCompare(b));
 const byDate=new Map(plan.days.map(day=>[day.date,day]));
 const days=dates.map(date=>{
  const day=byDate.get(date);
  return day?.visits.length?presentDay(day,settings):{date,coverage:'uncovered',entries:[],legs:[]};
 });
 return {days,missingDates:coverage.missingDates};
}
function hiddenSlot(days){
 return days.some(day=>day.entries.some(entry=>entry.kind==='protected'&&entry.slot.binding!=='current'));
}
function saveDecision(days,saved,contextMatches,missingDates){
 if(hiddenSlot(days)){return {canSaveDraft:false,reason:'record_review'}}
 // An intentionally empty day in a stored plan is not missing coverage.
 if(missingDates.length){return {canSaveDraft:false,reason:'coverage_review'}}
 if(!contextMatches){return {canSaveDraft:false,reason:'record_review'}}
 if(saved){return {canSaveDraft:false,reason:'already_saved'}}
 return {canSaveDraft:true,reason:null};
}
export function projectPartialDisplay({scope,plan,context,bindings,contextMatches,saved,readAppointment,readEvidence,at}){
 const {startDate,endDate}=context.expectedDates;
 const settings={scope,context,appointments:appointmentIndex(context.ownedAppointments),bound:new Map(bindings),
  readAppointment,readEvidence,at};
 const {days,missingDates}=displayDays(plan,settings);
 // Even a title-only replacement with a new revision cannot authorize save.
 const revisionsMatch=days.every(day=>day.entries.every(entry=>entry.kind!=='protected'||
  settings.bound.get(entry.slot.snapshot?.localId)===entry.slot.snapshot?.revision));
 return {version:1,requestId:scope.requestId,trip:{id:scope.tripId,revision:scope.tripRevision},startDate,endDate,
  days,total:null,readiness:'draft',canApprove:false,bookingExecuted:false,
  save:saveDecision(days,saved,contextMatches&&revisionsMatch,missingDates)};
}
