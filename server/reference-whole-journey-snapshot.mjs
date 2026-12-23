// #603/#320: internal candidate format for the existing generation ledger.
// This codec does not authorize a read, save, or provider action. The ledger
// transaction must resolve owner, attempt, expiry and current protected context
// before using the prepared record. Do not insert until all readers support it.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {inspectWholeJourneyConsistency} from './reference-whole-journey-diagnostics.mjs';
import {inspectCalibrationScenario} from './reference-whole-calibration-diagnostics.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('REFERENCE_WHOLE_SNAPSHOT_INVALID');
const literal=expected=>value=>value===expected;
const nil=literal(null);
const text=value=>typeof value==='string';
const label=value=>text(value)&&value.trim().length>0;
const integer=Number.isSafeInteger;
const natural=value=>integer(value)&&value>=0;
const positive=value=>integer(value)&&value>=1;
const oneOf=(...values)=>value=>values.includes(value);
const nullable=validate=>value=>value===null||validate(value);
const array=validate=>value=>Array.isArray(value)&&value.every(item=>validate(item));
const empty=value=>Array.isArray(value)&&value.length===0;
const uuid=value=>text(value)&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const date=value=>text(value)&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const stamp=value=>text(value)&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)&&
 date(value.slice(0,10))&&Number.isFinite(Date.parse(value));
function record(fields){
 const keys=Object.keys(fields);
 return value=>value!=null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)&&fields[key](value[key]));
}
const fact=record({basis:oneOf('source_reported','model_estimate','unknown'),
 verification:literal('unchecked'),sourceIds:empty,checkedAt:nil});
const unknownFact=value=>fact(value)&&value.basis==='unknown';
const place=record({name:label,address:nullable(text),identity:fact,location:fact});
const mode=oneOf('walk','bike','car','transit','taxi','rail','flight','ferry','other');
const proposal={origin:literal('model_suggestion'),bookingStatus:literal('proposal_only'),protectedBookingId:nil};
const price=units=>nullable(record({amount:value=>Number.isFinite(value)&&value>=0,
 currency:value=>text(value)&&/^[A-Z]{3}$/.test(value),unit:oneOf(...units),fetchedAt:nil}));
const travelPrice=price(['person','party','vehicle','unknown']);
const lodgingPrice=price(['room','person','party','unknown']);
function priceMatches(value,evidence){
 return value===null?unknownFact(evidence):evidence.basis==='model_estimate';
}
const alternativeFields=record({mode,durationMinutes:nullable(natural),duration:fact,cost:travelPrice,costEvidence:fact,note:nullable(text)});
const alternative=value=>alternativeFields(value)&&priceMatches(value.cost,value.costEvidence);
const segmentFields=record({id:label,role:oneOf('outbound','intercity','return'),fromStopId:label,toStopId:label,
 fromPlace:place,toPlace:place,mode,departAt:nullable(stamp),arriveAt:nullable(stamp),timing:fact,
 durationMinutes:nullable(natural),duration:fact,cost:travelPrice,costEvidence:fact,
 alternatives:array(alternative),note:nullable(label),...proposal});
const segment=value=>segmentFields(value)&&priceMatches(value.cost,value.costEvidence);
const optionFields=record({id:label,name:label,area:nullable(label),address:nullable(label),pricePerNight:lodgingPrice,
 priceEvidence:fact,identity:fact,location:fact,sourceIds:empty,...proposal});
const lodgingOption=value=>optionFields(value)&&priceMatches(value.pricePerNight,value.priceEvidence);
const groupFields=record({id:label,stopId:label,nights:array(date),chosenOptionId:nullable(label),
 selection:oneOf('unselected','proposed'),options:array(lodgingOption)});
const group=value=>groupFields(value)&&value.selection===(value.chosenOptionId===null?'unselected':'proposed');
const city={city:label,country:nullable(label),zone:label};
const stop=record({id:label,...city,arrivalDate:date,departureDate:date});
const binding=record({dayId:label,stopId:label,lodgingGroupId:nullable(label)});
const partyFields=record({adults:positive,children:natural});
const party=value=>partyFields(value)&&integer(value.adults+value.children);
const identity=record({id:uuid,revision:positive});
const journeyFields=record({version:literal(2),origin:record(city),startDate:date,endDate:date,travelers:party,
 stops:array(stop),travelSegments:array(segment),lodging:array(group),dayBindings:array(binding),
 referencePlan:value=>value!=null,bookingExecuted:literal(false)});
const snapshotFields=record({version:literal(6),kind:literal('reference_whole_fixture'),trip:identity,journey:journeyFields});
const savedFields=record({schemaVersion:literal(4),kind:literal('private_reference_trip'),
 trip:record({id:uuid,revision:positive,journey:journeyFields})});

// The v2 daily projection has exactly the v1 unverified shape plus the
// currently unpopulated daily cost/alternative fields. Check both, without a
// lossy cast of the stored journey or widening the v1 reader.
function legacyLeg({cost,costEvidence,alternatives,...leg}){
 if(cost!==null||!unknownFact(costEvidence)||!empty(alternatives)||!stamp(leg.departAt)||!stamp(leg.arriveAt)){
  throw invalid();
 }
 return leg;
}
function legacyDay(day){
 if(!Array.isArray(day?.legs))throw invalid();
 return {...day,legs:day.legs.map(leg=>legacyLeg(leg))};
}
function legacyPlan(plan){
 if(plan.version!==2||!Array.isArray(plan.days)||!empty(plan.issues))throw invalid();
 return restoreConditionalReferencePlan({...plan,version:1,days:plan.days.map(day=>legacyDay(day))});
}
function structuralAppointments(days){
 // Self-described appointments are suitable only for structural reading.
 // The approval path below independently compares them to owner-bound rows.
 return days.flatMap(day=>day.visits.filter(visit=>visit.kind==='protected').map(visit=>({
  id:visit.protectedActivityId,date:day.date,zone:day.zone,title:visit.title,place:visit.place.name,
  start:visit.start,durationMinutes:visit.durationMinutes
 })));
}
function optionDateValid(option){
 return date(option.intendedDate)&&(option.proposedStart===null||natural(option.proposedStart)&&option.proposedStart<=1440);
}
function consistent(journey,appointments,expectedInput=journey,currentChecks=true){
 const {issues,pending}=inspectWholeJourneyConsistency({journey,days:journey.referencePlan.days},
  {expectedDates:expectedInput,ownedAppointments:appointments,checkPartialTransportEndpoints:currentChecks,checkStopOrder:currentChecks});
 return issues.length===0&&!pending.some(item=>['LEG_MISSING','WHOLE_DAILY_TRANSPORT_UNKNOWN','WHOLE_DATE_COVERAGE_PARTIAL'].includes(item.code));
}
function validateJourney(journey){
 try{
  const plan=legacyPlan(journey.referencePlan);
  if(!plan.days.every(day=>day.preliminaryOptions.every(option=>optionDateValid(option)))||
   // Reading an existing version-6/4 record retains the original
   // structural rules. Preparation and approval recheck partial transport
   // endpoints and the order of activities at each stop in checkContext.
   !consistent(journey,structuralAppointments(plan.days),journey,false))throw invalid();
 }catch{throw invalid()}
}
export function restoreWholeReferenceDraft(raw){
 if(!snapshotFields(raw))throw invalid();
 validateJourney(raw.journey);
 return structuredClone(raw);
}
export function readWholeReferenceTripRecord(raw){
 if(!savedFields(raw))throw invalid();
 validateJourney(raw.trip.journey);
 return structuredClone(raw);
}
function matchesWindow(day,planning){
 const {visitWindow,mobility}=planning;
 return !(visitWindow.startBasis==='traveler'&&day.start<visitWindow.start||
  visitWindow.endBasis==='traveler'&&day.end>visitWindow.end||
  mobility?.kind==='require'&&day.legs.some(leg=>!mobility.modes.includes(leg.mode)));
}
function matchesInput(journey,input){
 return journey.origin.city.trim()===input.origin&&
  (input.originCountry===null||journey.origin.country===input.originCountry)&&
  journey.startDate===input.startDate&&journey.endDate===input.endDate&&
  isDeepStrictEqual(journey.travelers,input.travelers)&&
  journey.referencePlan.days.every(day=>matchesWindow(day,input.planning));
}
function checkContext(journey,{input,ownedAppointments}={}){
 const {modelInput,ownedAppointments:expected}=referenceWholeInput(input);
 if(!isDeepStrictEqual(expected,ownedAppointments)||!matchesInput(journey,modelInput)||!consistent(journey,ownedAppointments,modelInput)||inspectCalibrationScenario(input,journey).length){
  throw fail('REFERENCE_PROTECTED_CONTEXT_REQUIRED');
 }
}
export function prepareWholeReferenceDraft({tripId,revision,journey,context}={}){
 const snapshot=restoreWholeReferenceDraft({version:6,kind:'reference_whole_fixture',trip:{id:tripId,revision},journey});
 checkContext(snapshot.journey,context);
 return snapshot;
}
const approvalFields=record({saveMode:literal('planning'),baseRevision:positive,acceptTentativeActivities:literal(true)});
export function prepareWholeReferenceTripRecord({storedBody,expectedFingerprint,approval,context}={}){
 if(!approvalFields(approval)||!integer(approval.baseRevision+1))throw fail('REFERENCE_PLANNING_APPROVAL_REQUIRED');
 if(!text(storedBody)||!text(expectedFingerprint)||createHash('sha256').update(storedBody).digest('hex')!==expectedFingerprint){
  throw fail('REFERENCE_APPROVAL_STALE');
 }
 let raw;
 try{raw=JSON.parse(storedBody)}catch{throw invalid()}
 const snapshot=restoreWholeReferenceDraft(raw);
 if(snapshot.trip.revision!==approval.baseRevision)throw fail('REFERENCE_APPROVAL_STALE');
 checkContext(snapshot.journey,context);
 return readWholeReferenceTripRecord({schemaVersion:4,kind:'private_reference_trip',
  trip:{id:snapshot.trip.id,revision:approval.baseRevision+1,journey:snapshot.journey}});
}
