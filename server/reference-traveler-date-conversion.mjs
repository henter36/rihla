// Private, read-only handoff from an archived native draft to a new dated
// request. The prior plan is reference data, not a traveler instruction.
// This candidate is NOT a locked request, grant, dispatch or conversion.
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {validDate} from './reference-general-travel-dates.mjs';
import {fail,jsonHash,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('REFERENCE_CONVERSION_INVALID');
const keys=['tripId','baseRevision','requestId','startDate','endDate'];
export function travelerDateConversionCommand(value){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||
  !keys.every(key=>Object.hasOwn(value,key))||!uuid(value.tripId)||!uuid(value.requestId)||
  !Number.isSafeInteger(value.baseRevision)||value.baseRevision<2||
  !validDate(value.startDate)||!validDate(value.endDate)||value.startDate>value.endDate)throw invalid();
 return Object.fromEntries(keys.map(key=>[key,value[key]]));
}
function targetSession(target,command,trip){
 if(target.requestId!==command.requestId||target.requestId===trip.requestId||
  target.status!=='session_open'||target.snapshot!==null||target.receipt!==null)throw fail('REFERENCE_CONVERSION_TARGET_UNAVAILABLE');
 return {requestId:target.requestId,runId:target.runId,createdAt:target.timing.createdAt};
}
function dateSelection(snapshot,command){
 const confirmed={startDate:snapshot.context.startDate??null,endDate:snapshot.context.endDate??null};
 if(confirmed.startDate!==null&&confirmed.endDate!==null)throw fail('REFERENCE_CONVERSION_NOT_FLEXIBLE');
 const chosen={startDate:command.startDate,endDate:command.endDate};
 const changedKnownDates=Object.keys(confirmed).filter(key=>confirmed[key]!==null&&confirmed[key]!==chosen[key]);
 const durationDays=1+(Date.parse(chosen.endDate)-Date.parse(chosen.startDate))/86400000;
 return {confirmed,chosen,changedKnownDates,previousDurationDays:snapshot.input.durationDays??null,durationDays};
}
function datedInput(snapshot,selection,target){
 const input={...structuredClone(snapshot.input),requestId:target.requestId,...selection.chosen};
 // Explicitly chosen dates determine the new duration. Do not carry an old
 // flexible duration as a contradictory constraint; the difference is visible.
 if(Object.hasOwn(input,'durationDays'))input.durationDays=selection.durationDays;
 // Reuse the actual dated request validator (including protected dates,
 // travel windows and the date-line rules). Never manufacture a context.
 return buildGeneralCalibrationPreview(input,{model:snapshot.requestBody.model,runId:target.runId,createdAt:target.createdAt}).input;
}
function buildCandidate(owner,loaded,target,command){
 const {record,snapshot,projected}=loaded,{trip}=record;
 if(trip.revision!==command.baseRevision)throw fail('REFERENCE_CONVERSION_STALE');
 const selection=dateSelection(snapshot,command);
 const input=datedInput(snapshot,selection,target);
 const source={tripId:trip.id,baseRevision:trip.revision,requestId:trip.requestId,receiptId:trip.receiptId,
  archiveSha256:trip.archiveSha256,inputFingerprint:snapshot.inputFingerprint,requestFingerprint:trip.requestFingerprint,
  editsFingerprint:jsonHash(trip.edits)};
 // Replayed view reflects all accepted edits and selections; original
 // archived bytes remain linked by the source receipt, and never rewritten.
 const candidate={version:1,status:'date_conversion_prepared',source,target,selection:{...selection,
  suggested:structuredClone(projected.view.period)},input,
  priorPlan:{view:structuredClone(projected.view),review:structuredClone(projected.review)},
  bookingExecuted:false,dispatchApproved:false,networkExecuted:false};
 return {...candidate,candidateFingerprint:jsonHash({owner,candidate})};
}

export function prepareTravelerDateConversion(owner,loaded,targetState,command){
 return buildCandidate(owner,loaded,targetSession(targetState,command,loaded.record.trip),command);
}
// Rebuild from the current verified source and the already bound target.
// This is not a fresh session and cannot replace the original wire bytes.
export function recheckTravelerDateConversion(owner,loaded,draft){
 const command=travelerDateConversionCommand({tripId:draft.source.tripId,baseRevision:draft.source.baseRevision,
  requestId:draft.target.requestId,...draft.selection.chosen});
 const candidate=buildCandidate(owner,loaded,draft.target,command);
 if(candidate.candidateFingerprint!==draft.candidateFingerprint)throw fail('REFERENCE_CONVERSION_STALE');
 return candidate;
}
