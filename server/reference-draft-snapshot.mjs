// Version 3: internal, unverified reference draft in the existing generation
// ledger. It is not a legacy core trip, approved itinerary or provider receipt.
const fail=()=>Object.assign(new Error('REFERENCE_DRAFT_SNAPSHOT_INVALID'),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
const text=value=>typeof value==='string';
const label=value=>text(value)&&value.trim().length>0;
const integer=Number.isSafeInteger;
const nil=value=>value===null;
const literal=expected=>value=>value===expected;
const oneOf=(...values)=>value=>values.includes(value);
const nullable=validate=>value=>value===null||validate(value);
const array=validate=>value=>Array.isArray(value)&&value.every(item=>validate(item));
const empty=value=>Array.isArray(value)&&value.length===0;
function record(fields){
 const names=Object.keys(fields);
 return value=>value!=null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===names.length&&names.every(key=>Object.hasOwn(value,key)&&fields[key](value[key]));
}
const fact=record({basis:oneOf('source_reported','model_estimate','unknown'),verification:literal('unchecked'),
 sourceIds:empty,checkedAt:nil});
const place=record({name:label,address:nullable(text),identity:fact,location:fact});
const summary=record({text,fact});
const visit=record({id:label,title:label,place,kind:oneOf('place','protected'),protectedActivityId:nullable(label),
 start:integer,durationMinutes:integer,duration:fact,dateEvidence:fact,hours:fact,openingStart:nil,openingEnd:nil,
 summary:nullable(summary),price:nil,priceEvidence:fact,availability:literal('unknown'),availabilityEvidence:fact,
 note:nullable(text),readiness:literal('conditional')});
const leg=record({id:label,fromId:label,toId:label,mode:oneOf('walk','car','transit','taxi','rail','flight','ferry','other'),
 departAt:text,arriveAt:text,durationMinutes:integer,duration:fact,note:nullable(text)});
const option=record({id:label,title:label,place,intendedDate:text,proposedStart:nullable(integer),dateEvidence:fact,reason:label});
const day=record({id:label,date:text,zone:label,city:label,start:integer,end:integer,startPlace:place,endPlace:place,
 visits:array(visit),legs:array(leg),preliminaryOptions:array(option),freeTimeNote:nullable(text)});
const issue=record({dayId:nullable(label),activityId:nullable(label),
 code:oneOf('EVENT_DATE_UNVERIFIED','LEG_REVIEW_REQUIRED'),note:label,requiresTravelerInput:literal(false)});
const plan=record({version:literal(1),strategy:literal('reference_model'),days:array(day),sources:empty,
 readiness:literal('conditional'),issues:array(issue)});
const identity=record({id:value=>text(value)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value),
 revision:value=>integer(value)&&value>=1});
const snapshotShape=record({version:literal(3),kind:literal('reference_fixture'),trip:identity,referencePlan:plan});

export function restoreConditionalReferencePlan(raw){
 if(!plan(raw)||raw.days.length===0){throw fail()}
 return structuredClone(raw);
}
export function isReferenceDraftSnapshot(raw){
 return raw?.version===3;
}
export function restoreReferenceDraftSnapshot(raw){
 if(!snapshotShape(raw)||raw.referencePlan.days.length===0){throw fail()}
 return structuredClone(raw);
}
export function referenceDraftSnapshot({tripId,revision,referencePlan}={}){
 return restoreReferenceDraftSnapshot({version:3,kind:'reference_fixture',trip:{id:tripId,revision},referencePlan});
}
