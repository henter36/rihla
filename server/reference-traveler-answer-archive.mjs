// Read-only bridge to the existing receipt-bound, write-ahead raw archive.
// Callers supply a trusted server snapshot, not client-provided context.
// Never dispatches, rewrites the archive, or turns review into approval.
import {openGeneralOperatorArchive,archivedOperatorResponse} from './reference-general-operator-archive.mjs';
import {jsonHash} from './reference-general-rehearsal-record.mjs';
import {travelerContext} from './reference-traveler-answer-definition.mjs';
import {validTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {readTravelerAnswer} from './reference-traveler-answer-read.mjs';
import {projectTravelerAnswer} from './reference-traveler-answer-projection.mjs';
function contextMatches(snapshot){
 // Previously archived native answers have just the traveler context. The
 // optional library hints must instead be verified against the full trusted
 // V4-derived native snapshot and exact receipt, never today's library.
 return JSON.stringify(travelerContext(JSON.stringify(snapshot.context)))===snapshot.requestBody.input||
  validTravelerAnswerSnapshot(snapshot);
}
function checked(snapshot,receipt){
 if(!snapshot?.requestBody||!snapshot.context||snapshot.requestFingerprint!==receipt?.binding?.requestFingerprint||
  jsonHash(snapshot.requestBody)!==snapshot.requestFingerprint||jsonHash(snapshot.context)!==snapshot.contextFingerprint||
  !contextMatches(snapshot)){
  throw new Error('TRAVELER_ANSWER_ARCHIVE_BINDING_MISMATCH');
 }
}
export function recoverTravelerAnswer(directory,receipt,snapshot){
 checked(snapshot,receipt);
 const archive=openGeneralOperatorArchive(directory).read(receipt);
 if(archive===null)return {status:'archive_missing'};
 const saved={receiptId:archive.receiptId,bodySha256:archive.bodySha256,requestFingerprint:archive.requestFingerprint};
 const raw=archivedOperatorResponse(archive);
 if(raw===null)return {status:'original_only',archive:saved,reason:'TRAVELER_ANSWER_RESPONSE_UNREADABLE'};
 try{
  const answer=readTravelerAnswer(snapshot,raw);
  return {status:'projected',archive:saved,...projectTravelerAnswer(answer,snapshot.context)};
 }catch(error){
  // Failed parsing/projection is not permission to resend or erase the
  // original. Preserve diagnostics without logging private response content.
  const reason=typeof error.message==='string'&&/^TRAVELER_ANSWER_[A-Z_]+$/.test(error.message)?error.message:'TRAVELER_ANSWER_PROJECTION_FAILED';
  return {status:'original_only',archive:saved,reason};
 }
}

