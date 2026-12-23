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
const visitFields={id:label,title:label,place,kind:oneOf('place','protected'),protectedActivityId:nullable(label),
 start:integer,durationMinutes:integer,duration:fact,dateEvidence:fact,hours:fact,openingStart:nil,openingEnd:nil,
 summary:nullable(summary),price:nil,priceEvidence:fact,availability:literal('unknown'),availabilityEvidence:fact,
 note:nullable(text),readiness:literal('conditional')};
const visit=record(visitFields);
const wholeVisit=record({...visitFields,kind:oneOf('place','event','protected')});
const legFields={id:label,fromId:label,toId:label,mode:oneOf('walk','car','transit','taxi','rail','flight','ferry','other'),
 departAt:text,arriveAt:text,durationMinutes:integer,duration:fact,note:nullable(text)};
const leg=record(legFields);
const stamp=value=>text(value)&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&
 Number.isFinite(Date.parse(value))&&Number.isFinite(Date.parse(value.slice(0,10)))&&new Date(Date.parse(value.slice(0,10))).toISOString().slice(0,10)===value.slice(0,10);
const wholeLegShape=record({...legFields,departAt:nullable(stamp),arriveAt:nullable(stamp),
 durationMinutes:nullable(value=>integer(value)&&value>=0),cost:nil,costEvidence:value=>fact(value)&&value.basis==='unknown',alternatives:empty});
const wholeLeg=value=>wholeLegShape(value)&&(value.durationMinutes!==null||value.duration.basis==='unknown');
const option=record({id:label,title:label,place,intendedDate:text,proposedStart:nullable(integer),dateEvidence:fact,reason:label});
const dayShape=(legShape,visitShape=visit)=>record({id:label,date:text,zone:label,city:label,start:integer,end:integer,startPlace:place,endPlace:place,
 visits:array(visitShape),legs:array(legShape),preliminaryOptions:array(option),freeTimeNote:nullable(text)});
const day=dayShape(leg);
const issue=record({dayId:nullable(label),activityId:nullable(label),
 code:oneOf('EVENT_DATE_UNVERIFIED','LEG_REVIEW_REQUIRED'),note:label,requiresTravelerInput:literal(false)});
const planShape=(version,dayType)=>record({version:literal(version),strategy:literal('reference_model'),days:array(dayType),sources:empty,
 readiness:literal('conditional'),issues:array(issue)});
const plan=planShape(1,day);
const wholePlan=planShape(2,dayShape(wholeLeg,wholeVisit));
const identity=record({id:value=>text(value)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value),
 revision:value=>integer(value)&&value>=1});
const snapshotShape=record({version:literal(3),kind:literal('reference_fixture'),trip:identity,referencePlan:plan});

export function restoreConditionalReferencePlan(raw){
 if(!plan(raw)||raw.days.length===0){throw fail()}
 return structuredClone(raw);
}
// Whole v2 already declares nullable timestamps. This is NOT a v1
// cast: no null is replaced by a fabricated string and v1 stays strict.
export function restoreWholeConditionalReferencePlan(raw,{legacyCal07=false}={}){
 if(!wholePlan(raw)||raw.days.length===0||legacyCal07&&raw.days.some(day=>day.legs.some(leg=>leg.durationMinutes===null)||day.visits.some(v=>v.kind==='event')))throw fail();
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
