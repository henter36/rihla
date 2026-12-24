// #598: isolated conversion decision candidate. All arguments must already
// have passed shape validation and come from a trusted owner-scoped fixture.
// preview is the stored server preview, never a client-supplied replacement.
// No authorization, booking protection proof, persistence or provider calls.
import {isDeepStrictEqual} from 'node:util';
import {inspectUnifiedTiming} from './unified-trip-diagnostics.mjs';
import {inspectReferenceVisitTimes} from './reference-plan-schedule-diagnostics.mjs';
const fail=code=>Object.assign(new Error(code),{code});

function checkBinding(current,conversion,preview,decision){
 if(current.kind!=='flexible'||current.id!==conversion.tripId||
  current.id!==preview.tripId||current.id!==decision.tripId||
  current.draftId!==conversion.draftId||current.draftId!==preview.draftId||
  current.revision!==conversion.baseRevision||current.revision!==preview.baseRevision||
  current.revision!==decision.baseRevision||preview.previewId!==decision.previewId||
  preview.requestId!==conversion.requestId||conversion.requestId===current.requestId){
  throw fail('UNIFIED_CONVERSION_STALE');
 }
}
// Filling a missing date must not silently replace a known date. An
// explicitly changed known date is allowed, but must appear in the stored
// review with its exact old and new values before approval.
function checkKnownDates(current,preview){
 for(const field of ['startDate','endDate']){
  const before=current.timing[field],after=preview.timing[field];
  if(before===null||before===after){continue}
  if(!preview.changes.some(change=>change.field==='timing.'+field&&
   change.before===before&&change.after===after&&typeof change.reason==='string'&&change.reason.trim())){
   throw fail('UNIFIED_CONVERSION_REVIEW_REQUIRED');
  }
 }
}
function checkPreview(current,conversion,preview){
 if(preview.canApprove!==true||preview.bookingExecuted!==false||preview.journey.bookingExecuted!==false||
  !Number.isSafeInteger(current.revision+1)){
  throw fail('UNIFIED_CONVERSION_REVIEW_REQUIRED');
 }
 const {startDate,endDate}=preview.timing;
 if(startDate===null||endDate===null||inspectUnifiedTiming(preview.timing).length||
  startDate!==conversion.startDate||endDate!==conversion.endDate||
  startDate!==preview.journey.startDate||endDate!==preview.journey.endDate||
  !isDeepStrictEqual(current.context.protectedBookingRefs,preview.protectedBookingRefs)){
  throw fail('UNIFIED_CONVERSION_REVIEW_REQUIRED');
 }
}
export function prepareFlexibleConversionDecision({current,baseSnapshot,conversion,preview,decision}){
 checkBinding(current,conversion,preview,decision);
 if(!isDeepStrictEqual(current,baseSnapshot)){throw fail('UNIFIED_CONVERSION_STALE')}
 if(decision.decision==='reject'){return {status:'rejected',trip:structuredClone(current)}}
 if(decision.decision!=='approve'){throw fail('UNIFIED_CONVERSION_DECISION_INVALID')}
 checkPreview(current,conversion,preview);
 checkKnownDates(current,preview);
 // The preview flag is not proof that scheduled visits can coexist.
 // Keep the conditional transport information untouched; only check visit times here.
 if(inspectReferenceVisitTimes(preview.journey.referencePlan).length){
  throw fail('UNIFIED_CONVERSION_REVIEW_REQUIRED');
 }
 // Preserve the approved context. The journey retains its own evidence.
 // The caller must check current permission and protected facts inside
 // the eventual transaction; equality of reference IDs is not proof.
 const trip=structuredClone({kind:'dated',id:current.id,draftId:current.draftId,
  requestId:conversion.requestId,revision:current.revision+1,context:current.context,
  timing:preview.timing,sources:current.sources,uncertainties:current.uncertainties,
  bookingExecuted:false,journey:preview.journey});
 return {status:'approved_candidate',trip};
}
