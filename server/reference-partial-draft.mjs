// #643 approved partial reference plan: isolated projection and validation.
// The caller must obtain the owner-scoped context independently. No storage,
// route registration, provider call, approval, or change to the v1 reader.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {partialReferenceTaskDefinition,incompleteReferenceLeg} from './reference-partial-task-definition.mjs';
import {readReferencePlanFixtureResult,readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {inspectReferenceSchedule,inspectPartialReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {referenceDateCoverage} from './reference-partial-body.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_PARTIAL_DRAFT_INVALID'),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
const label=value=>typeof value==='string'&&value.trim().length>0;
const isGap=leg=>leg.status==='unverified';
const edge=(from,to)=>JSON.stringify([from,to]);
function anchors(day){return [day.id+':start',...day.visits.map(v=>v.id),day.id+':end']}
function pairs(day){
 const ids=anchors(day);
 return ids.slice(1).map((to,i)=>[ids[i],to]);
}
function checkContext(plan,{ownedAppointments,expectedDates}){
 if(!label(expectedDates?.startDate)||!label(expectedDates?.endDate)||
  referenceDateCoverage(plan.days,expectedDates).status!=='complete'||
  inspectReferenceProtected(plan,ownedAppointments).length){throw fail()}
 if(Array.isArray(expectedDates.days)){
  const byDate=new Map(expectedDates.days.map(day=>[day.date,day]));
  for(const day of plan.days){
   const expected=byDate.get(day.date);
   if(expected&&(day.zone!==expected.zone||day.start<expected.start||day.end>expected.end)){throw fail()}
  }
 }
}
function missingOnly(plan){
 const diagnostics=inspectReferenceSchedule(plan);
 if(diagnostics.some(d=>d.code!=='LEG_MISSING')){throw fail()}
 return diagnostics;
}
function gapFor(day,fromId,toId,reason='missing_leg'){
 const id='gap-'+createHash('sha256').update(JSON.stringify([day.id,fromId,toId])).digest('hex');
 return {id,fromId,toId,status:'unverified',mode:null,departAt:null,arriveAt:null,durationMinutes:null,reason};
}
function gapIssue(day,leg){
 return {dayId:day.id,activityId:leg.id,code:'LEG_MISSING',
  note:'انتقال غير متحقق؛ لا تعتمد توقيته قبل المراجعة.',requiresTravelerInput:false};
}
function projectDay(day,reasons){
 const existing=new Map(day.legs.map(leg=>[edge(leg.fromId,leg.toId),leg]));
 const legs=pairs(day).map(([from,to])=>existing.get(edge(from,to))??gapFor(day,from,to,reasons?.get(edge(from,to))));
 // Insertion alone is allowed, not silent reordering or removal.
 if(!isDeepStrictEqual(legs.filter(l=>!isGap(l)),day.legs)){throw fail()}
 return {...day,legs,transitionStatus:legs.some(l=>isGap(l))?'unverified':'unaffected'};
}
function checkedGap(leg){
 if(!isDeepStrictEqual(leg,{id:leg.id,fromId:leg.fromId,toId:leg.toId,status:'unverified',
  mode:null,departAt:null,arriveAt:null,durationMinutes:null,reason:leg.reason})||
  !['missing_leg','missing_timing','missing_mode'].includes(leg.reason)||
  !label(leg.id)||!label(leg.fromId)||!label(leg.toId)){throw fail()}
}
function checkedDay(day){
 const {transitionStatus,legs,...rest}=day;
 if(!isDeepStrictEqual(legs.map(l=>[l.fromId,l.toId]),pairs(day))){throw fail()}
 const gaps=legs.filter(l=>isGap(l));
 for(const gap of gaps){checkedGap(gap)}
 if(transitionStatus!==(gaps.length?'unverified':'unaffected')){throw fail()}
 return {day:{...rest,legs:legs.filter(l=>!isGap(l))},
  gaps:gaps.map(l=>({code:'LEG_MISSING',dayId:day.id,subjectId:l.toId})),
  issues:gaps.map(l=>gapIssue(day,l))};
}
function checkUniqueSubjects(days){
 const seen=new Set(days.flatMap(day=>[day.id+':start',day.id+':end']));
 for(const day of days){
  for(const item of [...day.visits,...day.legs,...day.preliminaryOptions]){
   if(seen.has(item.id)){throw fail()}
   seen.add(item.id);
  }
 }
}
// Validate the same restricted, unobserved slice on each future storage
// boundary. Reuse the strict legacy validator for all non-gap fields.
export function validatePartialReferenceDraft(plan,context){
 if(plan?.version!==3||plan.readiness!=='draft'||!Array.isArray(plan.days)||!Array.isArray(plan.issues)){throw fail()}
 const checked=plan.days.map(day=>checkedDay(day));
 const gaps=checked.flatMap(row=>row.gaps),issues=checked.flatMap(row=>row.issues);
 if(!gaps.length||!isDeepStrictEqual(plan.issues.filter(i=>i.code==='LEG_MISSING'),issues)){throw fail()}
 const complete=restoreConditionalReferencePlan({...plan,version:1,readiness:'conditional',
  days:checked.map(row=>row.day),issues:plan.issues.filter(i=>i.code!=='LEG_MISSING')});
 checkContext(complete,context);
 checkUniqueSubjects(plan.days);
 if(!isDeepStrictEqual(missingOnly(complete),gaps)){throw fail()}
 return structuredClone(plan);
}
// v1 can report a wholly absent edge without manufacturing a duration.
// Explicit null model fields require a separately versioned task; do not
// weaken the existing reader or discard a leg with contradictory times.
export function projectPartialReferenceDraft({response,ownedAppointments,expectedDates}){
 const {plan:raw}=normalizeReferenceEndpoints(readReferencePlanFixtureResult(response));
 if(raw.result!=='plan'){throw fail()}
 return projectRawPartial(raw,{ownedAppointments,expectedDates});
}
function projectRawPartial(raw,context,reasons=new Map()){
 checkContext(raw,context);
 if(!missingOnly(raw).length){throw fail()}
 const {plan}=projectUnverifiedReferenceDraft(raw);
 missingOnly(plan);
 const days=plan.days.map(day=>projectDay(day,reasons.get(day.id)));
 const issues=days.flatMap(day=>day.legs.filter(l=>isGap(l)).map(l=>gapIssue(day,l)));
 return validatePartialReferenceDraft({...plan,version:3,readiness:'draft',days,issues:[...plan.issues,...issues]},context);
}

// Explicit v2 task only. Never accept a null through the legacy v1 reader.
function stripIncomplete(day,reasons){
 const byEdge=new Map(day.legs.map(l=>[edge(l.fromId,l.toId),l]));
 const ordered=pairs(day).map(([from,to])=>byEdge.get(edge(from,to))).filter(Boolean);
 if(!isDeepStrictEqual(ordered,day.legs)){throw fail()}
 const partial=new Map();
 for(const leg of day.legs){
  if(incompleteReferenceLeg(leg)){
   const timing=[leg.departAt,leg.arriveAt,leg.durationMinutes].includes(null);
   partial.set(edge(leg.fromId,leg.toId),timing?'missing_timing':'missing_mode');
  }
 }
 reasons.set(day.id,partial);
 return {...day,legs:day.legs.filter(l=>!incompleteReferenceLeg(l))};
}
export function projectPartialReferenceTaskDraft({response,ownedAppointments,expectedDates}){
 const value=readVersionedPlanTaskValue(response,partialReferenceTaskDefinition());
 if(value.result!=='plan'||value.question!==null||!value.days.length){throw fail()}
 const {plan:raw}=normalizeReferenceEndpoints(value),context={ownedAppointments,expectedDates};
 checkContext(raw,context);
 checkUniqueSubjects(raw.days);
 if(inspectPartialReferenceSchedule(raw).some(d=>d.code!=='LEG_MISSING')){throw fail()}
 const reasons=new Map();
 const days=raw.days.map(day=>stripIncomplete(day,reasons));
 return projectRawPartial({...raw,days},context,reasons);
}

// #603: remove exactly one flexible visit from an independently validated
// owner snapshot. Reuse the gap representation; no estimate or rescheduling.
export function removePartialReferenceVisit(plan,context,{dayId,visitId}){
 const original=validatePartialReferenceDraft(plan,context);
 const day=original.days.find(d=>d.id===dayId);
 const index=day?.visits.findIndex(v=>v.id===visitId)??-1;
 if(index<0){throw removalError('NOT_FOUND')}
 const visit=day.visits[index];
 if(visit.kind!=='place'||visit.protectedActivityId!==null){throw removalError('PROTECTED_VISIT')}
 const incoming=day.legs[index],outgoing=day.legs[index+1];
 const gap=gapFor(day,incoming.fromId,outgoing.toId);
 const removed=new Set([visitId,incoming.id,outgoing.id]);
 const after={...day,visits:day.visits.filter(v=>v.id!==visitId),
  legs:[...day.legs.slice(0,index),gap,...day.legs.slice(index+2)],transitionStatus:'unverified'};
 const days=original.days.map(d=>d.id===dayId?after:d);
 const issues=[...original.issues.filter(i=>i.code!=='LEG_MISSING'&&!(i.dayId===dayId&&removed.has(i.activityId))),
  ...days.flatMap(d=>d.legs.filter(l=>isGap(l)).map(l=>gapIssue(d,l)))];
 try{return validatePartialReferenceDraft({...original,days,issues},context)}
 catch{throw removalError('INVALID_REMOVAL')}
}
const removalError=code=>Object.assign(new Error(code),{code});
