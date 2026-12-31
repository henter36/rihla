// An explicit approval means replacing the current *draft* revision, not
// booking, verification, or autonomous approval. The old record and both
// archived answers remain authoritative; no plan is supplied by the client.
import {isDeepStrictEqual} from 'node:util';
import {fail,jsonHash,uuid} from './reference-general-rehearsal-record.mjs';
import {recheckTravelerDateConversion} from './reference-traveler-date-conversion.mjs';
import {dateConversionClaimContext} from './reference-traveler-date-conversion-request.mjs';
import {readDateConversionProjection} from './reference-traveler-date-conversion-result.mjs';
import {readTravelerAnswerTripRecord} from './reference-traveler-trip-record.mjs';
import {validDate} from './reference-general-travel-dates.mjs';

const stale=()=>fail('REFERENCE_CONVERSION_STALE');
export function conversionApprovalCommand(v){
 const keys=['tripId','baseRevision','requestId'];
 if(!v||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k))||!uuid(v.tripId)||!uuid(v.requestId)||
  !Number.isSafeInteger(v.baseRevision)||v.baseRevision<2||!Number.isSafeInteger(v.baseRevision+1))throw fail('REFERENCE_CONVERSION_INVALID');
 return Object.fromEntries(keys.map(k=>[k,v[k]]));
}
function sourceMatches(state,loaded,command){
 const source=state.snapshot.source,trip=loaded.record.trip;
 return loaded.record.schemaVersion===6&&trip.id===command.tripId&&trip.revision===command.baseRevision&&
  source.tripId===trip.id&&source.baseRevision===trip.revision;
}
const label=value=>typeof value==='string'?value.normalize('NFKC').trim().toLowerCase():null;
const localMinute=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3)):null;
function literalAppointmentPreserved(projected,appointment){
 if(!appointment)return false;
 const matches=projected.view.days.flatMap(day=>day.schedule.filter(entry=>entry.kind==='activity'&&
  label(entry.title)===label(appointment.title)&&label(entry.place?.name)===label(appointment.place)&&day.date===appointment.date)
  .map(entry=>({day,entry})));
 if(matches.length!==1)return false;
 const {day,entry}=matches[0],start=localMinute(entry.start),end=localMinute(entry.end);
 // When one zone is unreported, retain the exact traveler-supplied local
 // date/time and duration; do not assert an absolute instant.
 return (appointment.zone===null||day.zone===null)&&start===appointment.start&&
  (end===null?entry.durationMinutes:end-start)===appointment.durationMinutes;
}
function unresolvedProtection(projected,context){
 return projected.review.unresolved.filter(f=>{
  if(f.code==='APPOINTMENT_UNRESOLVED')return true;
  if(f.code!=='APPOINTMENT_TIMING_UNRESOLVED')return false;
  return !literalAppointmentPreserved(projected,(context.ownedAppointments??[]).find(a=>a.id===f.id));
 });
}
function blockers(projected,chosen,context){
 const {original,review}=projected;
 // A missing/ambiguous protected appointment cannot replace the retained
 // source's protection. Other missing data is not a reason to block a draft.
 const protectedUnknown=unresolvedProtection(projected,context);
 // Match the existing explicit date-line edge, not an inferred exception.
 const edge=context.travelerScenario?.dateLineCrossing===true?86400000:0;
 const first=Date.parse(chosen.startDate)-edge,last=Date.parse(chosen.endDate)+edge;
 const outside=projected.view.days.filter(day=>validDate(day.date)&&day.schedule.some(entry=>entry.kind==='activity')&&
  (Date.parse(day.date)<first||Date.parse(day.date)>last)).map(day=>({code:'CONVERSION_DAY_OUTSIDE_CHOSEN_DATES',id:day.id}));
 return [...review.conflicts,...protectedUnknown,...outside,...(original.question!==null?[{code:'CONVERSION_QUESTION_PENDING',id:null}]:[])];
}
function approvalFingerprint(owner,record,state,archive,comparisonFingerprint){
 return jsonHash({owner,source:record,snapshot:state.snapshot.snapshotFingerprint,archive,
  context:state.receipt.conversion.contextFingerprint,comparisonFingerprint});
}
function promotedRecord(source,state,archive,comparisonFingerprint,previewFingerprint){
 const draft=state.snapshot,context=state.receipt.conversion.context;
 const trip={id:source.trip.id,revision:source.trip.revision+1,requestId:state.requestId,receiptId:archive.receiptId,
  requestFingerprint:archive.requestFingerprint,archiveSha256:archive.bodySha256,destination:context.destination??null,
  startDate:draft.selection.chosen.startDate,endDate:draft.selection.chosen.endDate,readiness:'draft',bookingExecuted:false,edits:[]};
 return readTravelerAnswerTripRecord({kind:'private_reference_trip',schemaVersion:7,trip,
  conversion:{source,snapshotFingerprint:draft.snapshotFingerprint,comparisonFingerprint,previewFingerprint}});
}
export function dateConversionApproval(owner,directory,state,loaded,command){
 if(!sourceMatches(state,loaded,command))throw stale();
 const base={tripId:command.tripId,baseRevision:command.baseRevision,requestId:state.requestId,bookingExecuted:false};
 const result=readDateConversionProjection(directory,state);
 if(result.status!=='date_conversion_projected')return {preview:{...base,status:result.status,canApprove:false,previewFingerprint:null}};
 const draft=state.snapshot,candidate=recheckTravelerDateConversion(owner,loaded,draft);
 const context=dateConversionClaimContext(owner,candidate,loaded.acceptedEdits,draft);
 if(!isDeepStrictEqual(context.input,state.receipt.conversion.input)||!isDeepStrictEqual(context.context,state.receipt.conversion.context))throw stale();
 const {projected,archive,reference}=result;
 const issues=blockers(projected,draft.selection.chosen,context.context),canApprove=issues.length===0;
 const comparisonFingerprint=jsonHash({proposed:projected.view,review:projected.review});
 const previewFingerprint=canApprove?approvalFingerprint(owner,loaded.record,state,archive,comparisonFingerprint):null;
 const preview={...base,status:'date_conversion_approval_preview',canApprove,previewFingerprint,previous:reference.priorPlan,
  proposed:projected.view,review:projected.review,acceptedEdits:reference.acceptedEdits,blockers:issues,archive};
 if(!canApprove)return {preview};
 const record=promotedRecord(loaded.record,state,archive,comparisonFingerprint,previewFingerprint);
 return {preview,record};
}
// Existing approvals use the immutable source/receipt/bytes and persisted
// comparison seal, not today's blocker policy or presentation fingerprint.
// A later change to review rules cannot revoke the already saved revision.
export function readCommittedConversion(owner,directory,state,loaded,record){
 const source=loaded.record.trip,draft=state.snapshot,bound=draft.source;
 const expected={tripId:source.id,baseRevision:source.revision,requestId:source.requestId,receiptId:source.receiptId,
  archiveSha256:source.archiveSha256,inputFingerprint:loaded.snapshot.inputFingerprint,requestFingerprint:source.requestFingerprint,
  editsFingerprint:jsonHash(source.edits)};
 if(!isDeepStrictEqual(bound,expected)||record.trip.requestId!==state.requestId)throw stale();
 const result=readDateConversionProjection(directory,state);
 if(result.status!=='date_conversion_projected')throw fail('GENERAL_TRIP_REVIEW_REQUIRED');
 const {archive,projected}=result,{comparisonFingerprint,previewFingerprint}=record.conversion;
 if(approvalFingerprint(owner,loaded.record,state,archive,comparisonFingerprint)!==previewFingerprint)throw stale();
 const initial=promotedRecord(loaded.record,state,archive,comparisonFingerprint,previewFingerprint),context=state.receipt.conversion.context;
 return {initial,projected,context,snapshot:{...draft,context,input:state.receipt.conversion.input,inputFingerprint:state.receipt.conversion.inputFingerprint}};
}
export function conversionApprovalSaved(record){
 const {trip,conversion}=record;
 return {status:'date_conversion_saved',trip:{id:trip.id,revision:conversion.source.trip.revision+1},
  requestId:trip.requestId,previewFingerprint:conversion.previewFingerprint,bookingExecuted:false};
}
