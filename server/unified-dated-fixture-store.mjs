// #598 isolated SQLite proof only. The host supplies a previously checked,
// owner-scoped preview (including time, sources and booking checks) on stage
// and first save. Never take this capability or the preview from a client.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {assertUnifiedFixtureDatabase} from './unified-fixture-database.mjs';
import {matchesDatedDestinationShape,matchesUnifiedFixtureShape} from './unified-saved-fixture-reader.mjs';
import {inspectDatedDestinationSnapshot} from './unified-dated-destination-diagnostics.mjs';
import {matchFirstDatedSave} from './unified-dated-save-match.mjs';

const ttl=GENERATION_LIMITS.ttlMinutes*60000;
function check(ok){
 if(!ok){throw Object.assign(new Error('DATED_FIXTURE_INVALID'),{code:'DATED_FIXTURE_INVALID'})}
}
function fingerprint(ownerId,created,preview){
 return createHash('sha256').update(JSON.stringify(['dated-fixture-v1',ownerId,created,preview])).digest('hex');
}
function transaction(db,work){
 assertUnifiedFixtureDatabase(db);
 db.exec('BEGIN IMMEDIATE');
 try{
  const result=work();
  db.exec('COMMIT');
  return result;
 }catch(error){db.exec('ROLLBACK');throw error}
}
function checkedPreview(context,ownerId,id){
 check(context?.ownerId===ownerId);
 const {request,identity,snapshot,ownedAppointments}=context;
 check(matchesUnifiedFixtureShape('UnifiedTripRequestProposed',request)&&request.requestId===id);
 check(request.tripId===null&&request.baseRevision===null&&request.draftId===null&&request.intent==='plan');
 check(matchesDatedDestinationShape(snapshot)&&snapshot.status==='preview'&&snapshot.revision===1);
 check(inspectDatedDestinationSnapshot(snapshot,{request,identity,ownedAppointments}).length===0);
 return structuredClone(snapshot);
}
function match(ownerId,snapshot,command){
 const result=matchFirstDatedSave({ownerId,previewRow:{ownerId,snapshot},command});
 check(result);
 return result;
}
export function datedFixtureAccess(db,{ownerId,readCheckedPreview,clock=Date.now}={}){
 assertUnifiedFixtureDatabase(db);
 check(typeof ownerId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(ownerId));
 const attempt=db.prepare('SELECT * FROM owned_attempts WHERE owner_id=? AND id=?');
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const trip=db.prepare('SELECT revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 function now(){
  const value=clock();
  check(Number.isSafeInteger(value+ttl)&&Number.isSafeInteger(value)&&value>=0);
  return value;
 }
 function trusted(id){
  check(typeof readCheckedPreview==='function');
  return checkedPreview(readCheckedPreview(ownerId,id),ownerId,id);
 }
 function stage(id){
  return transaction(db,()=>{
   const preview=trusted(id),created=now(),expires=created+ttl;
   check(!attempt.get(ownerId,id)&&!trip.get(ownerId,preview.tripId));
   db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
    .run(ownerId,id,created,fingerprint(ownerId,created,preview),preview.tripId,preview.revision,expires);
   db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)')
    .run(ownerId,id,expires,JSON.stringify(preview));
   return preview;
  });
 }
 function read(id){
  assertUnifiedFixtureDatabase(db);
  const row=trip.get(ownerId,id);
  if(!row){return null}
  const snapshot=JSON.parse(row.body);
  check(matchesDatedDestinationShape(snapshot)&&snapshot.status==='saved'&&snapshot.tripId===id&&snapshot.revision===row.revision);
  const receipt=attempt.get(ownerId,snapshot.requestId);
  check(receipt?.status==='saved'&&receipt.result_trip_id===id&&receipt.result_revision===null&&receipt.result_expires_at===null);
  check(!draft.get(ownerId,snapshot.requestId));
  check(receipt.input_fingerprint===fingerprint(ownerId,receipt.created_at,{...snapshot,status:'preview'}));
  return snapshot;
 }
 function first(row,command){
  const id=command.requestId,record=draft.get(ownerId,id);
  check(row.status==='draft_ready'&&record?.expires_at===row.result_expires_at&&row.result_expires_at===row.created_at+ttl);
  const preview=JSON.parse(record.body);
  check(isDeepStrictEqual(preview,trusted(id)));
  const expected=match(ownerId,preview,command),time=now();
  check(time>=row.created_at&&time<record.expires_at);
  check(expected.tripId===row.result_trip_id&&expected.revision===row.result_revision);
  check(row.input_fingerprint===fingerprint(ownerId,row.created_at,preview));
  db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)')
   .run(expected.tripId,ownerId,expected.revision,JSON.stringify({...preview,status:'saved'}));
  check(db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready'").run(ownerId,id).changes===1);
  check(db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?').run(ownerId,id).changes===1);
  const snapshot=read(expected.tripId);
  check(expected.matchesReadback({ownerId,snapshot}));
  return snapshot;
 }
 function save(command){
  check(matchesUnifiedFixtureShape('UnifiedTripSaveProposed',command));
  return transaction(db,()=>{
   const row=attempt.get(ownerId,command.requestId);
   check(row);
   if(row.status!=='saved'){return first(row,command)}
   const snapshot=read(row.result_trip_id);
   match(ownerId,{...snapshot,status:'preview'},command);
   return snapshot;
  });
 }
 return Object.freeze({stage,save,read});
}
