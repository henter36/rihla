// Private native owned-trip envelope for the isolated V4 host.
// The persisted plan contains model claims, not verified sources, bookings
// or live authority. The trusted request context is retained for validation.
import {reviewGeneralJourneyResponse} from './reference-general-journey-review.mjs';
import {fail,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('GENERAL_TRIP_RECORD_INVALID');
const fields=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const raw=plan=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(plan)}]}]});
export function reviewStoredGeneralPlan(record,plan=record.trip.plan){
 return reviewGeneralJourneyResponse({taskIdentity:record.taskIdentity,requestBody:{input:JSON.stringify(record.context)}},raw(plan));
}
export function isGeneralReferenceTrip(record){
 return record?.kind==='private_reference_trip'&&record.schemaVersion===5;
}
export function readGeneralReferenceTripRecord(record){
 if(!fields(record,['kind','schemaVersion','taskIdentity','context','trip'])||!isGeneralReferenceTrip(record))throw invalid();
 const {trip,context}=record;
 if(!fields(trip,['id','revision','requestId','receiptId','requestFingerprint','destination','startDate','endDate','plan','bookingExecuted','readiness'])||
  !uuid(trip.id)||!uuid(trip.requestId)||!uuid(trip.receiptId)||trip.id===trip.requestId||
  !digest(trip.requestFingerprint)||!Number.isSafeInteger(trip.revision)||trip.revision<2||
  trip.bookingExecuted!==false||!['conditional','draft'].includes(trip.readiness)||!context||
  trip.destination!==context.destination)throw invalid();
 const review=reviewStoredGeneralPlan(record),dates=review.dateProposal??context;
 if(trip.startDate!==dates.startDate||trip.endDate!==dates.endDate)throw invalid();
 if(!review.canSaveDraft||trip.readiness==='conditional'&&!review.canApprove)throw invalid();
 return structuredClone(record);
}
export function prepareGeneralReferenceTrip({id,state,receiptScope='single_offline_rehearsal',intent='approve'}){
 if(state?.status!=='completed'||state.receipt?.scope!==receiptScope)throw invalid();
 const {snapshot,result,receipt}=state;
 let review;
 try{review=reviewGeneralJourneyResponse(snapshot,result.response)}
 catch{throw fail('GENERAL_TRIP_REVIEW_REQUIRED')}
 if(!['draft','approve'].includes(intent)||!review.canSaveDraft||intent==='approve'&&!review.canApprove)throw fail('GENERAL_TRIP_REVIEW_REQUIRED');
 const context=JSON.parse(snapshot.requestBody.input),{destination}=context;
 const {startDate,endDate}=review.dateProposal??context;
 return readGeneralReferenceTripRecord({kind:'private_reference_trip',schemaVersion:5,taskIdentity:snapshot.taskIdentity,context,
  trip:{id,revision:2,requestId:snapshot.requestId,receiptId:receipt.receiptId,requestFingerprint:snapshot.requestFingerprint,
   destination,startDate,endDate,plan:review.claims,bookingExecuted:false,readiness:intent==='draft'?'draft':'conditional'}});
}
