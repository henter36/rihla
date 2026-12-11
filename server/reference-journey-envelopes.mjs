// Internal presentation adapters for the native reference fixture.
// Shapes follow the proposed reference-journey-envelopes example in #485.
// No HTTP registration, authorization, dispatch, approval or persistence here.
// Only pass results obtained from the existing owner-scoped fixture access.
import {referenceDraftSnapshot,restoreConditionalReferencePlan} from './reference-draft-snapshot.mjs';
import {readReferenceTripRecord} from './reference-trip-record.mjs';
import {referenceQuestionBody,readReferenceQuestionBody} from './reference-question-body.mjs';

const invalid=()=>Object.assign(new Error('REFERENCE_ENVELOPE_INVALID'),{code:'REFERENCE_ENVELOPE_INVALID'});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const validRevision=value=>Number.isSafeInteger(value)&&value>=1;
const timestamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;

export function referenceDraftEnvelope(result){
 if(result?.status!=='draft_ready'||!uuid(result.requestId)||!timestamp(result.expiresAt)){throw invalid()}
 const snapshot=referenceDraftSnapshot({tripId:result.draftTripId,revision:result.draftRevision,referencePlan:result.referencePlan});
 return {status:'itinerary_draft',requestId:result.requestId,expiresAt:result.expiresAt,
  trip:snapshot.trip,referencePlan:snapshot.referencePlan,canApprove:true,bookingExecuted:false};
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

function partialOutcome(result){
 if(!Array.isArray(result.missingDates)||result.missingDates.length===0||
  result.missingDates.some(d=>typeof d!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d))){throw invalid()}
 return {status:'partial_plan',plan:restoreConditionalReferencePlan(result.plan),missingDates:[...result.missingDates]};
}

export function referenceBlockedEnvelope(requestId,result){
 if(!uuid(requestId)){throw invalid()}
 let outcome;
 if(result?.status==='needs_input'){
  outcome=readReferenceQuestionBody(referenceQuestionBody({question:result.question,reason:result.reason}));
 }else if(result?.status==='partial_plan'){
  outcome=partialOutcome(result);
 }else{throw invalid()}
 return {requestId,status:'blocked',outcome};
}
