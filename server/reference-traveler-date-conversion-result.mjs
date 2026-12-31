// Private comparison of the archived conversion result with the locked
// prior plan. Projection never rewrites the archive or approves the trip.
import {openGeneralOperatorArchive,archivedOperatorResponse} from './reference-general-operator-archive.mjs';
import {readDateConversionAnswer} from './reference-traveler-answer-read.mjs';
import {projectTravelerAnswer} from './reference-traveler-answer-projection.mjs';
import {fail,jsonHash} from './reference-general-rehearsal-record.mjs';

export function projectDateConversionAnswer(state,raw){
 const original=readDateConversionAnswer(state.snapshot,raw);
 return projectTravelerAnswer(original,state.receipt.conversion.context);
}
export function recoverDateConversionResult(directory,state){
 const status={status:state.status,requestId:state.requestId,source:state.snapshot.source,canApprove:false,bookingExecuted:false};
 if(!state.receipt)return status;
 const archive=openGeneralOperatorArchive(directory).read(state.receipt);
 if(!archive)return {...status,status:'archive_missing'};
 const saved={receiptId:archive.receiptId,bodySha256:archive.bodySha256,requestFingerprint:archive.requestFingerprint};
 const raw=archivedOperatorResponse(archive);
 if(raw===null)return {...status,status:'original_only',archive:saved,reason:'TRAVELER_ANSWER_RESPONSE_UNREADABLE'};
 if(state.result&&jsonHash(state.result.response)!==jsonHash(raw))throw fail('REFERENCE_CONVERSION_LEDGER_INVALID');
 try{
  const projected=projectDateConversionAnswer(state,raw),reference=JSON.parse(state.snapshot.requestBody.input).conversionReference;
  return {...status,status:'date_conversion_projected',archive:saved,previous:reference.priorPlan,
   proposed:projected.view,review:projected.review,acceptedEdits:reference.acceptedEdits};
 }catch(error){
  const reason=typeof error.message==='string'&&/^TRAVELER_ANSWER_[A-Z_]+$/.test(error.message)?error.message:'TRAVELER_ANSWER_PROJECTION_FAILED';
  return {...status,status:'original_only',archive:saved,reason};
 }
}
