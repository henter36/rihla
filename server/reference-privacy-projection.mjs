// Internal fixture projection for the proposed native reference privacy export.
// The trusted caller owns the read transaction and authenticates ownerId.
// No new retention, no copy of temporary bodies into long-lived export rows,
// no writes, no provider calls, no registration on the public HTTP store.
import {generationDraftsForExport} from './generation-job-store.mjs';
import {ownedTripRecordReader,isNativeReferenceTrip} from './owned-trip-record-reader.mjs';
import {readReferenceQuestionBody} from './reference-question-body.mjs';
import {readReferencePartialBody} from './reference-partial-body.mjs';
import {readReferenceReviewBody} from './reference-review-body.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_PRIVACY_PROJECTION_INVALID'),{code:'REFERENCE_PRIVACY_PROJECTION_INVALID'});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const revision=value=>Number.isSafeInteger(value)&&value>=1;
const draftRef=draft=>({requestId:draft.requestId,tripId:draft.trip.id,revision:draft.trip.revision,expiresAt:Date.parse(draft.expiresAt)});
const outcomeRef=row=>({requestId:row.id,expiresAt:row.expires_at});
function checkReferences(refs){
 if(!Array.isArray(refs?.drafts)||!Array.isArray(refs.outcomes)||
  !refs.drafts.every(d=>d!=null&&uuid(d.requestId)&&uuid(d.tripId)&&revision(d.revision)&&time(d.expiresAt))||
  !refs.outcomes.every(o=>o!=null&&uuid(o.requestId)&&time(o.expiresAt))){throw fail()}
}
function decodeOutcome(row){
 const body=JSON.parse(row.body);
 if(body.kind==='reference_question_fixture'){return readReferenceQuestionBody(body)}
 if(body.kind==='reference_partial_fixture'){return readReferencePartialBody(body)}
 if(body.kind==='reference_review_fixture'){return readReferenceReviewBody(body)}
 throw fail();
}
export function referencePrivacyProjectionAccess(db,{ownerId,referenceFixtures=false}={}){
 if(referenceFixtures!==true||typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)){throw fail()}
 const records=ownedTripRecordReader(db,ownerId);
 const blocked=db.prepare("SELECT a.id,d.expires_at,d.body FROM owned_attempts a JOIN owned_generation_drafts d ON d.owner_id=a.owner_id AND d.id=a.id WHERE a.owner_id=? AND a.status='blocked' AND a.input_fingerprint IS NOT NULL AND d.expires_at>? ORDER BY a.id");
 const draftsAt=at=>generationDraftsForExport(db,ownerId,at).filter(draft=>Object.hasOwn(draft,'referencePlan')||Object.hasOwn(draft,'journey'));
 const outcomesAt=at=>blocked.all(ownerId,at);
 function capture(at){
  if(!time(at)){throw fail()}
  return {drafts:draftsAt(at).map(draft=>draftRef(draft)),outcomes:outcomesAt(at).map(row=>{
   decodeOutcome(row);
   return outcomeRef(row);
  })};
 }
 function read(refs,at){
  if(!time(at)){throw fail()}
  checkReferences(refs);
  const drafts=new Map(refs.drafts.map(d=>[d.requestId,d]));
  const outcomes=new Map(refs.outcomes.map(o=>[o.requestId,o]));
  const generationDrafts=draftsAt(at).filter(d=>{
   const ref=drafts.get(d.requestId);
   return ref!=null&&ref.tripId===d.trip.id&&ref.revision===d.trip.revision&&ref.expiresAt===Date.parse(d.expiresAt);
  });
  const generationOutcomes=outcomesAt(at).filter(row=>outcomes.get(row.id)?.expiresAt===row.expires_at)
   .map(row=>({requestId:row.id,expiresAt:new Date(row.expires_at).toISOString(),outcome:decodeOutcome(row)}));
  return {generationDrafts,generationOutcomes};
 }
 return Object.freeze({capture,read,savedTrips:()=>records.list().filter(record=>isNativeReferenceTrip(record))});
}
