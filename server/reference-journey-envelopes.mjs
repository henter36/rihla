// Internal presentation adapters for the native reference fixture.
// Shapes follow the proposed reference-journey-envelopes example in #485.
// No HTTP registration, authorization, dispatch, approval or persistence here.
// Only pass results obtained from the existing owner-scoped fixture access.
import {restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {readNativeReferenceTripView} from './reference-native-snapshot.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {ownedTripRecordReader,isNativeReferenceTrip,isWholeReferenceTrip} from './owned-trip-record-reader.mjs';
import {readReferenceTripRecord} from './reference-trip-record.mjs';
import {referenceQuestionBody,readReferenceQuestionBody} from './reference-question-body.mjs';
import {referenceReviewBody,readReferenceReviewBody} from './reference-review-body.mjs';

const invalid=()=>Object.assign(new Error('REFERENCE_ENVELOPE_INVALID'),{code:'REFERENCE_ENVELOPE_INVALID'});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const validRevision=value=>Number.isSafeInteger(value)&&value>=1;
const timestamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

// A caller must read the current owner-scoped appointments and pass its clock.
// This is advisory; the approval transaction rechecks the current context.
export function referenceDraftEnvelope(result,{ownedAppointments,now}={}){
 if(result?.status!=='draft_ready'||!uuid(result.requestId)||!timestamp(result.expiresAt)){throw invalid()}
 const snapshot=readNativeReferenceTripView({tripId:result.draftTripId,revision:result.draftRevision,referencePlan:result.referencePlan});
 const canApprove=Number.isSafeInteger(now)&&now>=0&&now<Date.parse(result.expiresAt)&&
  Array.isArray(ownedAppointments)&&inspectReferenceProtected(snapshot.referencePlan,ownedAppointments).length===0;
 return {status:'itinerary_draft',requestId:result.requestId,expiresAt:result.expiresAt,
  trip:snapshot.trip,referencePlan:snapshot.referencePlan,canApprove,bookingExecuted:false};
}

export function referenceSavedEnvelope(result){
 if(result?.status!=='fixture_itinerary_saved'||!uuid(result.tripId)||!validRevision(result.revision)||
  result.bookingExecuted!==false||result.availabilityConfirmed!==false){throw invalid()}
 return {status:'itinerary_saved',trip:{id:result.tripId,revision:result.revision},bookingExecuted:false};
}

export function referenceModelEnvelope(trip){
 const record=readReferenceTripRecord({schemaVersion:2,kind:'private_reference_trip',trip});
 return {kind:record.kind,...record.trip};
}

const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;

function partialOutcome(result){
 if(!Array.isArray(result.missingDates)||result.missingDates.length===0||
  result.missingDates.some((d,i)=>!date(d)||(i>0&&result.missingDates[i-1]>=d))){throw invalid()}
 const plan=restoreConditionalReferencePlan(result.plan);
 const present=new Set(plan.days.map(day=>day.date));
 if(result.missingDates.some(d=>present.has(d))){throw invalid()}
 return {status:'partial_plan',plan,missingDates:[...result.missingDates]};
}

export function referenceBlockedEnvelope(requestId,result){
 if(!uuid(requestId)){throw invalid()}
 let outcome;
 if(result?.status==='needs_input'){
  outcome=readReferenceQuestionBody(referenceQuestionBody({question:result.question,reason:result.reason}));
 }else if(result?.status==='partial_plan'){
  outcome=partialOutcome(result);
 }else if(result?.status==='review_needed'){
  outcome=readReferenceReviewBody(referenceReviewBody(result));
 }else{throw invalid()}
 return {requestId,status:'blocked',outcome};
}

const unknownProgress=()=>({done:null,total:null});
function localDate(zone,now){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now)).map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
function savedPhase(first,last,now){
 if(localDate(first.zone,now)<first.date){return 'before'}
 if(localDate(last.zone,now)>last.date){return 'after'}
 return 'during';
}
// Native summaries only, for a trusted owner and an internal fixture caller.
// The other stages and traveler count are unknown: the native record has no
// booking/link/manage state. actionCount counts surfaced actions (none here).
export function referenceFixtureSummaries(db,{ownerId,now,referenceFixtures=false}={}){
 if(referenceFixtures!==true||!Number.isSafeInteger(now)||now<0){throw invalid()}
 return ownedTripRecordReader(db,ownerId).list().filter(record=>isNativeReferenceTrip(record)&&!isWholeReferenceTrip(record)).map(({trip})=>{
  const days=trip.referencePlan.days,first=days[0],last=days.at(-1);
  const cities=[...new Set(days.map(day=>day.city))];
  return {kind:'private_reference_trip',id:trip.id,revision:trip.revision,
   destination:cities.join(' — '),destinationCity:cities.length===1?cities[0]:null,
   destinationCountry:null,phase:savedPhase(first,last,now),startDate:first.date,endDate:last.date,
   zone:days.every(day=>day.zone===first.zone)?first.zone:null,travelers:null,travelerParty:null,
   stages:{plan:{done:days.filter(day=>day.visits.length>0).length,total:days.length},
    book:unknownProgress(),link:unknownProgress(),manage:unknownProgress()},actionCount:0,image:null};
 });
}
