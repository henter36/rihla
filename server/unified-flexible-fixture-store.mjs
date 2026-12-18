// #598 offline transaction proof. Accepts isolated in-memory fixtures and the
// explicit synthetic background restart proof with trusted snapshots. Not a public
// store or an authorization/retention implementation. Never register in HTTP.
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {createHash} from 'node:crypto';
import {prepareFlexibleConversionDecision} from './unified-flexible-conversion-candidate.mjs';
import {readUnifiedSavedFixture,readUnifiedSavedTripValue} from './unified-saved-fixture-reader.mjs';
import {prepareFirstFlexibleTrip} from './unified-flexible-save-candidate.mjs';
import {assertUnifiedFixtureDatabase} from './unified-fixture-database.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const validOwner=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const revision=value=>Number.isSafeInteger(value)&&value>=1;
function decodeSaved(row){
 try{return readUnifiedSavedFixture(row)}
 catch(error){
  if(error.code==='UNIFIED_SAVED_RECORD_INVALID'){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}
  throw error;
 }
}
function checkSave(save){
 if(!uuid(save.requestId)||!uuid(save.draftId)||!revision(save.resultRevision)||
  save.tripId!==null||save.baseRevision!==null){throw fail('UNIFIED_FIXTURE_SAVE_INVALID')}
}
function decisionFingerprint(conversionId,decision){
 if(!uuid(conversionId)||!uuid(decision.requestId)||!uuid(decision.tripId)||!uuid(decision.previewId)||
  !revision(decision.baseRevision)||!['approve','reject'].includes(decision.decision)||conversionId===decision.requestId){
  throw fail('UNIFIED_FIXTURE_DECISION_INVALID');
 }
 return createHash('sha256').update(JSON.stringify(['fixture-conversion-decision-v1',conversionId,
  decision.tripId,decision.previewId,decision.baseRevision,decision.decision])).digest('hex');
}
function matches(record,save){
 return record!=null&&record.trip.requestId===save.requestId&&record.trip.draftId===save.draftId&&record.resultRevision===save.resultRevision;
}
// Structural coverage for services, not verification of provider state.
// The trusted reader, never the proposed service, supplies the booking type.
const reviewRequired=()=>fail('UNIFIED_CONVERSION_REVIEW_REQUIRED');
function protectedServices(journey){
 const services=journey.travelSegments.map(service=>({service,kind:'travel'}));
 for(const group of journey.lodging){
  const chosen=group.options.find(option=>option.id===group.chosenOptionId);
  if(chosen){services.push({service:chosen,kind:'lodging'})}
 }
 return services.filter(({service})=>service.protectedBookingId!==null);
}
function coveredServices(journey,bookings){
 const covered=new Set();
 for(const {service,kind} of protectedServices(journey)){
  const id=service.protectedBookingId;
  if(bookings.get(id)?.kind!==kind||service.bookingStatus==='proposal_only'||
   service.origin==='model_suggestion'){throw reviewRequired()}
  // A lodging reservation may cover several nights; classification is not
  // proof of its actual dates, provider status or price.
  covered.add(id);
 }
 return covered;
}
function checkProtectedSchedule(trip,ownerId,readProtectedVisit){
 const {context,journey}=trip;
 const bookings=new Map();
 const fixed=new Set(context.fixedAppointmentRefs);
 function resolve(category,id){
  const fact=readProtectedVisit?.(ownerId,trip.id,category,id);
  if(fact?.id!==id){throw reviewRequired()}
  return fact;
 }
 for(const id of context.protectedBookingRefs){
  if(fixed.has(id)){throw reviewRequired()}
  const fact=resolve('booking',id);
  if(!['visit','travel','lodging'].includes(fact.kind)){throw reviewRequired()}
  bookings.set(id,fact);
 }
 const covered=coveredServices(journey,bookings);
 const appointments=[...fixed].map(id=>resolve('appointment',id));
 for(const [id,fact] of bookings){
  if(fact.kind==='visit'){appointments.push(fact)}
  else if(!covered.has(id)){throw reviewRequired()}
 }
 if(inspectReferenceProtected(journey.referencePlan,appointments).length){throw reviewRequired()}
}
export function flexibleFixtureAccess(db,{ownerId,clock=Date.now,assertFirstSaveContext,readProtectedVisit,backgroundProof=false}={}){
 const assertStorage=()=>assertUnifiedFixtureDatabase(db,{backgroundProof,ownerId});
 assertStorage();
 if(!validOwner(ownerId)){throw fail('UNIFIED_FIXTURE_OWNER_REQUIRED')}
 if((backgroundProof||assertFirstSaveContext!==undefined)&&typeof assertFirstSaveContext!=='function'){
  throw fail('UNIFIED_FIXTURE_CONTEXT_GUARD_INVALID');
 }
 const attempt=db.prepare("SELECT status,input_fingerprint,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL");
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const saved=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const update=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 const receipt=db.prepare('INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision) VALUES(?,?,?,?,?,?,?)');
 const settle=db.prepare("UPDATE owned_attempts SET status=?,result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 function read(id){assertStorage();if(!uuid(id)){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}return decodeSaved(saved.get(ownerId,id))?.trip??null}
 function replay(row,save){
  const record=decodeSaved(saved.get(ownerId,row.result_trip_id));
  if(!matches(record,save)){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  return record.trip;
 }
 function first(row,save,now){
  const body=draft.get(ownerId,save.requestId);
  if(row.status!=='draft_ready'||!body||row.result_revision!==save.resultRevision||
   row.result_expires_at!==body.expires_at||body.expires_at<=now){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  const snapshot=JSON.parse(body.body);
  if(snapshot.kind!=='unified_flexible_fixture'||snapshot.version!==1){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}
  const trip=prepareFirstFlexibleTrip({request:snapshot.request,outcome:snapshot.outcome,save,tripId:row.result_trip_id});
  // Validate before consuming the draft, including fields outside the planner checks.
  readUnifiedSavedTripValue(trip);
  insert.run(trip.id,ownerId,trip.revision,JSON.stringify({version:1,kind:'private_flexible_fixture',resultRevision:save.resultRevision,trip}));
  if(mark.run(ownerId,save.requestId,trip.id,save.resultRevision,body.expires_at).changes!==1||
   remove.run(ownerId,save.requestId).changes!==1){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  return trip;
 }
 function saveFirst(save){
  assertStorage();checkSave(save);
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock(),row=attempt.get(ownerId,save.requestId);
   if(!Number.isSafeInteger(now)||now<0||!row){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
   // The connected fixture supplies a trusted synchronous context check
   // under this same write transaction, including on an idempotent replay.
   // Offline pre-seeded transaction tests need no authorization service.
   if(assertFirstSaveContext&&assertFirstSaveContext(save)!==true){throw fail('UNIFIED_FIXTURE_CONTEXT_GUARD_INVALID')}
   const trip=row.status==='saved'?replay(row,save):first(row,save,now);
   db.exec('COMMIT');return trip;
  }catch(error){db.exec('ROLLBACK');throw error}
 }
 function replayDecision(row,decision,fingerprint){
  if(row.input_fingerprint!==fingerprint||row.result_trip_id!==decision.tripId||
   row.status!==(decision.decision==='approve'?'saved':'blocked')){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  const current=decodeSaved(saved.get(ownerId,decision.tripId));
  if(!current||current.trip.revision!==row.result_revision){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  return {status:decision.decision==='approve'?'approved':'rejected',trip:current.trip};
 }
 function conversionSnapshot(conversionId,decision,now){
  const row=attempt.get(ownerId,conversionId),body=draft.get(ownerId,conversionId);
  if(row==null||body==null){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  if(row.status!=='draft_ready'||row.result_trip_id!==decision.tripId||
   row.result_revision!==decision.baseRevision||body.expires_at!==row.result_expires_at||
   body.expires_at<=now){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  const snapshot=JSON.parse(body.body);
  if(snapshot.kind!=='unified_conversion_fixture'||snapshot.version!==1||
   snapshot.conversion?.requestId!==conversionId){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}
  return {snapshot,expires:body.expires_at};
 }
 function applyConversion(current,trip,decision){
  const creationRequestId=current.trip.requestId;
  const creation=attempt.get(ownerId,creationRequestId);
  if(creation?.status!=='saved'||creation.result_trip_id!==trip.id){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  const body=JSON.stringify({...current,version:2,creationRequestId,trip});
  decodeSaved({id:trip.id,revision:trip.revision,body});
  checkProtectedSchedule(trip,ownerId,readProtectedVisit);
  if(update.run(trip.revision,body,ownerId,trip.id,decision.baseRevision).changes!==1){
   throw fail('UNIFIED_FIXTURE_CONVERSION_STALE');
  }
 }
 function commitDecision(conversionId,decision,fingerprint,now){
  const {snapshot,expires}=conversionSnapshot(conversionId,decision,now);
  const current=decodeSaved(saved.get(ownerId,decision.tripId));
  if(!current){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  const result=prepareFlexibleConversionDecision({...snapshot,current:current.trip,decision});
  const approved=result.status==='approved_candidate',trip=result.trip;
  if(approved){applyConversion(current,trip,decision)}
  const status=approved?'saved':'blocked';
  if(settle.run(status,ownerId,conversionId,trip.id,decision.baseRevision,expires).changes!==1||
   remove.run(ownerId,conversionId).changes!==1){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
  receipt.run(ownerId,decision.requestId,now,status,fingerprint,trip.id,trip.revision);
  return {status:approved?'approved':'rejected',trip};
 }
 // conversionId is a trusted fixture lookup, not an extra public API field.
 // Only the stored preview is used. Replays bind the exact decision and
 // revision; no real authorization or booking verification is performed.
 function decideConversion(conversionId,decision){
  assertUnifiedFixtureDatabase(db);
  const fingerprint=decisionFingerprint(conversionId,decision);
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock();
   if(!Number.isSafeInteger(now)||now<0){throw fail('UNIFIED_FIXTURE_CONVERSION_STALE')}
   const previous=attempt.get(ownerId,decision.requestId);
   const result=previous?replayDecision(previous,decision,fingerprint):commitDecision(conversionId,decision,fingerprint,now);
   db.exec('COMMIT');return result;
  }catch(error){db.exec('ROLLBACK');throw error}
 }
 return Object.freeze({read,saveFirst,decideConversion});
}
