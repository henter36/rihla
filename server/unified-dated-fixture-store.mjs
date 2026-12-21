// #598 first-save transaction proof, memory by default. The optional restart
// proof requires the registered temporary database and fixed synthetic owner.
// Never register in HTTP or write to a native/shared trip store. Owner scope,
// independent request/appointment identity and evidence decisions are supplied
// by the synthetic host. No dispatch, booking, repair or conversion to V2.
import {createHash} from 'node:crypto';
import {assertUnifiedFixtureDatabase} from './unified-fixture-database.mjs';
import {isDeepStrictEqual} from 'node:util';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {matchesDatedDestinationShape,matchesUnifiedFixtureShape} from './unified-saved-fixture-reader.mjs';
import {inspectDatedDestinationSnapshot} from './unified-dated-destination-diagnostics.mjs';
import {inspectDatedDestinationTimeConsistency} from './reference-whole-journey-diagnostics.mjs';
import {matchFirstDatedSave} from './unified-dated-save-match.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('DATED_FIXTURE_RECORD_INVALID');
const stale=()=>fail('DATED_FIXTURE_SAVE_STALE');
const review=()=>fail('DATED_FIXTURE_REVIEW_REQUIRED');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const shape=matchesDatedDestinationShape;
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
function parse(body){
 try{return JSON.parse(body)}catch{throw invalid()}
}
const datedKind='private_dated_destination_fixture';
function decodeSaved(row,envelope){
 if(envelope==null){throw invalid()}
 const snapshot=envelope.snapshot;
 if(Object.keys(envelope).length!==4||envelope.kind!==datedKind||
  envelope.version!==1||!shape(snapshot)||snapshot.status!=='saved'||
  envelope.contentSha256!==digest(snapshot)||snapshot.tripId!==row.id||snapshot.revision!==row.revision){throw invalid()}
 return snapshot;
}
function decodePreview(body){
 const envelope=parse(body);
 if(envelope==null){throw invalid()}
 const snapshot=envelope.snapshot;
 if(Object.keys(envelope).length!==3||envelope.kind!=='unified_dated_destination_fixture'||
  envelope.version!==1||!shape(snapshot)||snapshot.status!=='preview'){throw invalid()}
 return snapshot;
}
function checkCommand(command){
 if(!matchesUnifiedFixtureShape('UnifiedTripSaveProposed',command)||
  command.tripId!==null||command.baseRevision!==null){throw stale()}
}
function saveEnvelope(snapshot){
 const saved={...structuredClone(snapshot),status:'saved'};
 return JSON.stringify({kind:datedKind,version:1,contentSha256:digest(saved),snapshot:saved});
}
function fingerprint(ownerId,created,preview){
 return createHash('sha256').update(JSON.stringify(['dated-fixture-v1',ownerId,created,preview])).digest('hex');
}
function transaction(db,assertStorage,work){
 assertStorage();
 db.exec('BEGIN IMMEDIATE');
 try{
  const result=work();
  db.exec('COMMIT');
  return result;
 }catch(error){db.exec('ROLLBACK');throw error}
}
const ttl=GENERATION_LIMITS.ttlMinutes*60000;
function checkContext(snapshot,context,assertEvidence,ownerId){
 if(!context||!matchesUnifiedFixtureShape('UnifiedTripRequestProposed',context.request)||
  context.ownerId!==ownerId||context.request.intent!=='plan'||context.request.draftId!==null||
  context.request.tripId!==null||context.request.baseRevision!==null){throw review()}
 if(inspectDatedDestinationSnapshot(snapshot,context).length||
  inspectDatedDestinationTimeConsistency(snapshot.journey).issues.length){throw review()}
 // This is an independently supplied fixture decision, not source verification
 // by the store; a source name in the model output alone is not evidence.
 if(assertEvidence({ownerId,snapshot:structuredClone(snapshot)})!==true){throw review()}
}
export function datedFixtureAccess(db,{ownerId,clock=Date.now,assertAccess,readCheckedPreview,assertEvidence,backgroundProof=false}={}){
 const assertStorage=()=>assertUnifiedFixtureDatabase(db,{ownerId,backgroundProof});
 assertStorage();
 if(typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)||
  typeof assertAccess!=='function'){
  throw fail('DATED_FIXTURE_SCOPE_REQUIRED');
 }
 const attempt=db.prepare('SELECT created_at,input_fingerprint,status,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL');
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const saved=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const owned=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? ORDER BY id');
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 function authorized(requestId,tripId){
  if(assertAccess({ownerId,requestId,tripId})!==true){throw fail('DATED_FIXTURE_SCOPE_REQUIRED')}
 }
 function now(){
  const time=clock();
  if(!Number.isSafeInteger(time)||time<0||!Number.isSafeInteger(time+ttl)){throw stale()}
  return time;
 }
 function trusted(requestId){
  if(typeof readCheckedPreview!=='function'||typeof assertEvidence!=='function'){throw review()}
  const context=readCheckedPreview(ownerId,requestId);
  if(context?.ownerId!==ownerId){throw fail('DATED_FIXTURE_SCOPE_REQUIRED')}
  const snapshot=structuredClone(context.snapshot);
  if(!shape(snapshot)||snapshot.requestId!==requestId||snapshot.status!=='preview'||snapshot.revision!==1){throw invalid()}
  authorized(requestId,snapshot.tripId);
  checkContext(snapshot,context,assertEvidence,ownerId);
  return snapshot;
 }
 function stage(id){
  return transaction(db,assertStorage,()=>{
   if(!uuid(id)||attempt.get(ownerId,id)){throw stale()}
   const preview=trusted(id),created=now(),expires=created+ttl;
   if(saved.get(ownerId,preview.tripId)){throw stale()}
   db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
    .run(ownerId,id,created,fingerprint(ownerId,created,preview),preview.tripId,preview.revision,expires);
   const body=JSON.stringify({kind:'unified_dated_destination_fixture',version:1,snapshot:preview});
   db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)').run(ownerId,id,expires,body);
   return preview;
  });
 }
 function read(tripId){
  assertStorage();
  if(!uuid(tripId)){throw invalid()}
  const record=saved.get(ownerId,tripId);
  if(!record){return null}
  return checkedTrip(record,parse(record.body));
 }
 function checkedTrip(record,envelope){
  const snapshot=decodeSaved(record,envelope),tripId=record.id;
  authorized(snapshot.requestId,tripId);
  const row=attempt.get(ownerId,snapshot.requestId);
  if(row?.status!=='saved'||row.result_trip_id!==tripId||row.result_revision!==null||row.result_expires_at!==null||
   draft.get(ownerId,snapshot.requestId)||row.input_fingerprint!==fingerprint(ownerId,row.created_at,{...snapshot,status:'preview'})){
   throw invalid();
  }
  return snapshot;
 }
 // Private projection only. Reuse detail checks before revealing even
 // the destination. Never turn a failed receipt check into an empty list.
 function list(){
  assertStorage();
  const trips=[];
  for(const record of owned.iterate(ownerId)){
   const envelope=parse(record.body);
   if(envelope?.kind!==datedKind&&envelope?.snapshot?.kind!=='dated_destination'){continue}
   const trip=checkedTrip(record,envelope);
   trips.push({id:trip.tripId,revision:trip.revision,kind:trip.kind,
    destination:trip.context.destination,timing:trip.timing,readiness:trip.readiness});
  }
  return {trips};
 }
 function match(snapshot,command){
  const proof=matchFirstDatedSave({ownerId,previewRow:{ownerId,snapshot},command});
  if(!proof){throw stale()}
  return proof;
 }
 function replay(row,command){
  const snapshot=read(row.result_trip_id);
  if(!snapshot){throw stale()}
  const proof=match({...snapshot,status:'preview'},command);
  if(!proof.matchesReadback({ownerId,snapshot})){throw stale()}
  return snapshot;
 }
 function readyPreview(row,requestId){
  const body=draft.get(ownerId,requestId),time=now();
  if(row.status!=='draft_ready'||!body||body.expires_at!==row.result_expires_at||
   body.expires_at!==row.created_at+ttl||time<row.created_at||body.expires_at<=time){throw stale()}
  const preview=decodePreview(body.body);
  if(preview.requestId!==requestId||preview.tripId!==row.result_trip_id||preview.revision!==row.result_revision||
   preview.revision!==1||row.input_fingerprint!==fingerprint(ownerId,row.created_at,preview)){throw invalid()}
  return {preview,expiresAt:body.expires_at};
 }
 // A lookup by request only reads the staged or consumed snapshot. Never
 // invoke the preview/evidence resolver here: re-checking for approval is
 // the save transaction's responsibility, not a side effect of recovery.
 function recover(requestId){
  assertStorage();
  if(!uuid(requestId)){throw invalid()}
  const row=attempt.get(ownerId,requestId);
  if(!row){return null}
  authorized(requestId,row.result_trip_id);
  if(row.status==='saved'){
   const snapshot=read(row.result_trip_id);
   if(!snapshot||snapshot.requestId!==requestId){throw invalid()}
   return snapshot;
  }
  const {preview}=readyPreview(row,requestId);
  if(saved.get(ownerId,preview.tripId)){throw invalid()}
  return preview;
 }
 function first(row,command){
  if(row.result_revision!==command.resultRevision){throw stale()}
  const {preview,expiresAt}=readyPreview(row,command.requestId),proof=match(preview,command);
  if(!isDeepStrictEqual(preview,trusted(command.requestId))){throw invalid()}
  const time=now();
  if(time<row.created_at||time>=expiresAt){throw stale()}
  insert.run(proof.tripId,ownerId,proof.revision,saveEnvelope(preview));
  if(mark.run(ownerId,command.requestId,proof.tripId,proof.revision,expiresAt).changes!==1||
   remove.run(ownerId,command.requestId).changes!==1){throw stale()}
  const snapshot=read(proof.tripId);
  if(!proof.matchesReadback({ownerId,snapshot})){throw invalid()}
  return snapshot;
 }
 function saveFirst(command){
  checkCommand(command);
  return transaction(db,assertStorage,()=>{
   const row=attempt.get(ownerId,command.requestId);
   if(!row){throw stale()}
   authorized(command.requestId,row.result_trip_id);
   return row.status==='saved'?replay(row,command):first(row,command);
  });
 }
 return Object.freeze({stage,recover,read,list,saveFirst});
}
