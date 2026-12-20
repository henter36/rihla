// #603/#320 isolated SQLite fixture. Same owner ledger and expiry as other
// generation attempts; no new storage, provider, HTTP registration or
// permission. readContext must be synchronous and bound to this owner by
// the trusted fixture host (never supplied by an HTTP approval body).
import {isDeepStrictEqual} from 'node:util';
import {generationJobAccess,generationInputFingerprint} from './generation-job-store.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {prepareWholeReferenceDraft,restoreWholeReferenceDraft,prepareWholeReferenceTripRecord} from './reference-whole-journey-snapshot.mjs';
import {ownedTripRecordReader,isWholeReferenceTrip} from './owned-trip-record-reader.mjs';
import {deriveWholeVisitEdit,wholeVisitEditCommand} from './reference-whole-visit-edit.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const stale=()=>fail('REFERENCE_APPROVAL_STALE');
const conflict=()=>fail('GENERATION_LEDGER_CONFLICT');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const time=value=>Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const hash=body=>generationInputFingerprint(body);
const initialRevision=1;
const savedRevision=initialRevision+1;

function transaction(db,operation){
 db.exec('BEGIN IMMEDIATE');
 try{const result=operation();db.exec('COMMIT');return result}
 catch(error){db.exec('ROLLBACK');throw error}
}
function claimContext(id,readContext){
 const context=structuredClone(readContext(id));
 const normalized=referenceWholeInput(context?.input);
 if(normalized.requestId!==id||!isDeepStrictEqual(normalized.ownedAppointments,context.ownedAppointments)){
  throw fail('REFERENCE_PROTECTED_CONTEXT_REQUIRED');
 }
 const {fingerprint}=referenceWholeTaskDefinition();
 const input=JSON.stringify({kind:'whole_reference_fixture',requestId:id,modelInput:normalized.modelInput,
  ownedAppointments:normalized.ownedAppointments,taskFingerprint:fingerprint});
 return {context,input,fingerprint:hash(input)};
}
function checkedDraft(row,stored,at){
 if(row?.status!=='draft_ready'||!stored||row.result_expires_at<=at||stored.expires_at!==row.result_expires_at){
  throw stale();
 }
 const snapshot=restoreWholeReferenceDraft(JSON.parse(stored.body));
 if(snapshot.trip.id!==row.result_trip_id||snapshot.trip.revision!==row.result_revision)throw conflict();
 return snapshot;
}
const receipt=trip=>({status:'itinerary_saved',trip:{id:trip.id,revision:savedRevision},bookingExecuted:false});
function recoveredDraft(id,row,snapshot,stored,canApprove){
 return {status:'itinerary_draft',requestId:id,expiresAt:new Date(row.result_expires_at).toISOString(),
  trip:snapshot.trip,journey:snapshot.journey,canApprove,bookingExecuted:false,snapshotFingerprint:hash(stored.body)};
}
function checkedOptions(options){
 if(options?.referenceFixtures!==true||typeof options.clock!=='function'||typeof options.readContext!=='function'||
  typeof options.ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(options.ownerId)){
  throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED');
 }
}

export function wholeReferenceLedgerAccess(db,{ownerId,clock=Date.now,readContext,referenceFixtures=false}={}){
 checkedOptions({ownerId,clock,readContext,referenceFixtures});
 const jobs=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const records=ownedTripRecordReader(db,ownerId);
 const attempt=db.prepare("SELECT id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL");
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const finish=db.prepare("UPDATE owned_attempts SET status='draft_ready',result_trip_id=?,result_revision=?,result_expires_at=?,resume_input=NULL,resume_expires_at=NULL,discovery_checkpoint=NULL,discovery_expires_at=NULL,review_checkpoints=NULL,inspection_checkpoints=NULL WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint=? AND execution_token IS NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const put=db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=? AND input_fingerprint=?");
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const editAttempt=db.prepare("SELECT id,input_fingerprint FROM owned_attempts WHERE owner_id=? AND result_trip_id=? AND status='saved' AND input_fingerprint IS NOT NULL");
 const updateTrip=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 function now(){const at=clock();if(!time(at)){throw conflict()}return at}
 function requireId(id){if(!uuid(id))throw conflict()}
 function claim(id){
  requireId(id);
  return jobs.claimGenerationJob(id,claimContext(id,readContext).input);
 }
 function checkedContext(id,row){
  const binding=claimContext(id,readContext);
  if(binding.fingerprint!==row.input_fingerprint)throw stale();
  return binding.context;
 }
 function complete(id,{tripId,projected}={}){
  requireId(id);requireId(tripId);
  if(id===tripId||projected?.status!=='conditional_draft')throw conflict();
  return transaction(db,()=>{
   const row=attempt.get(ownerId,id);
   if(row?.status!=='started')throw conflict();
   const context=checkedContext(id,row),expiresAt=row.created_at+GENERATION_LIMITS.ttlMinutes*60000;
   if(!time(expiresAt)||expiresAt<=now())throw stale();
   const snapshot=prepareWholeReferenceDraft({tripId,revision:initialRevision,journey:projected.journey,context});
   const body=JSON.stringify(snapshot);
   if(finish.run(tripId,initialRevision,expiresAt,ownerId,id,row.input_fingerprint).changes!==1)throw conflict();
   put.run(ownerId,id,expiresAt,body);
   return recoveredDraft(id,{result_expires_at:expiresAt},snapshot,{body},true);
  });
 }
 function readWhole(tripId){
  requireId(tripId);
  const record=records.read(tripId);
  if(record&&!isWholeReferenceTrip(record))throw conflict();
  return record;
 }
 function contextMatches(id,row,snapshot){
  try{
   const context=checkedContext(id,row);
   prepareWholeReferenceDraft({tripId:snapshot.trip.id,revision:snapshot.trip.revision,journey:snapshot.journey,context});
   return true;
  }catch{return false}
 }
 function recover(id){
  requireId(id);
  return transaction(db,()=>{
   const row=attempt.get(ownerId,id);
   if(!row)return null;
   if(row.status==='saved'){
    const saved=readWhole(row.result_trip_id);
    return saved?{status:'saved',requestId:id,tripId:saved.trip.id,revision:saved.trip.revision}:null;
   }
   if(row.status!=='draft_ready'){
    checkedContext(id,row);
    return {status:'unknown_outcome',requestId:id};
   }
   const at=now();
   if(row.result_expires_at<=at)return null;
   const stored=draft.get(ownerId,id),snapshot=checkedDraft(row,stored,at);
   return recoveredDraft(id,row,snapshot,stored,contextMatches(id,row,snapshot));
  });
 }
 function replayApproval(row,tripId,options,context){
  const saved=readWhole(tripId);
  if(!saved||saved.trip.revision!==savedRevision||row.result_trip_id!==tripId)throw stale();
  // The initial snapshot is canonical and immutable until its only save.
  // Reconstruct the exact bytes rather than retain an extra private copy.
  const snapshot=prepareWholeReferenceDraft({tripId,revision:initialRevision,journey:saved.trip.journey,context});
  const record=prepareWholeReferenceTripRecord({storedBody:JSON.stringify(snapshot),...options,context});
  if(!isDeepStrictEqual(saved,record))throw stale();
  return receipt(saved.trip);
 }
 function approve(id,{tripId,approval,expectedFingerprint}={}){
  requireId(id);requireId(tripId);
  return transaction(db,()=>{
   const row=attempt.get(ownerId,id);
   if(!row||row.result_trip_id!==tripId)throw stale();
   const context=checkedContext(id,row),options={approval,expectedFingerprint};
   if(row.status==='saved')return replayApproval(row,tripId,options,context);
   const stored=draft.get(ownerId,id),snapshot=checkedDraft(row,stored,now());
   const record=prepareWholeReferenceTripRecord({storedBody:stored.body,...options,context});
   if(record.trip.revision!==snapshot.trip.revision+1)throw stale();
   insert.run(record.trip.id,ownerId,record.trip.revision,JSON.stringify(record));
   if(mark.run(ownerId,id,tripId,snapshot.trip.revision,row.result_expires_at,row.input_fingerprint).changes!==1||
    remove.run(ownerId,id).changes!==1)throw stale();
   return receipt(record.trip);
  });
 }
 function deriveEdit(command){
  const input=wholeVisitEditCommand(command),record=readWhole(input.tripId);
  if(!record)throw fail('REFERENCE_EDIT_NOT_FOUND');
  if(record.trip.revision!==input.baseRevision)throw fail('REFERENCE_EDIT_STALE');
  const rows=editAttempt.all(ownerId,input.tripId);
  if(rows.length!==1)throw fail('REFERENCE_EDIT_CONTEXT_REQUIRED');
  const row=rows[0],context=checkedContext(row.id,row);
  const {candidate,impact}=deriveWholeVisitEdit(record,input,context);
  const previewFingerprint=hash(JSON.stringify({ownerId,requestId:row.id,input,record,candidate,contextFingerprint:row.input_fingerprint}));
  const preview={status:'visit_edit_preview',...input,impact,previewFingerprint,bookingExecuted:false};
  return {candidate,preview};
 }
 function previewVisitEdit(command){
  return transaction(db,()=>deriveEdit(command).preview);
 }
 function approveVisitEdit(command,expectedFingerprint){
  return transaction(db,()=>{
   const {candidate,preview}=deriveEdit(command);
   if(preview.previewFingerprint!==expectedFingerprint)throw fail('REFERENCE_EDIT_STALE');
   const {id,revision}=candidate.trip;
   if(updateTrip.run(revision,JSON.stringify(candidate),ownerId,id,preview.baseRevision).changes!==1)throw fail('REFERENCE_EDIT_STALE');
   return {status:'visit_edit_saved',trip:{id,revision},activityId:preview.activityId,
    proposedStart:preview.proposedStart,bookingExecuted:false};
  });
 }
 function list(){
  return records.list().filter(record=>isWholeReferenceTrip(record)).map(record=>({kind:record.kind,...record.trip}));
 }
 function get(tripId){
  const record=readWhole(tripId);
  return record?{kind:record.kind,...record.trip}:null;
 }
 return Object.freeze({claim,complete,recover,approve,list,get,previewVisitEdit,approveVisitEdit,readJob:jobs.readGenerationJob});
}
