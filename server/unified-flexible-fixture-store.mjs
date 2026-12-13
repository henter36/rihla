// #598 offline transaction proof. Accepts ONLY an isolated in-memory SQLite
// fixture with pre-seeded, shape-validated trusted snapshots. Not a public
// store or an authorization/retention implementation. Never register in HTTP.
import {prepareFirstFlexibleTrip} from './unified-flexible-save-candidate.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const validOwner=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const revision=value=>Number.isSafeInteger(value)&&value>=1;
function assertMemory(db){
 const databases=db.prepare('PRAGMA database_list').all();
 if(databases.length!==1||databases[0].name!=='main'||databases[0].file!==''){
  throw fail('UNIFIED_FIXTURE_MEMORY_REQUIRED');
 }
}
function decodeSaved(row){
 if(!row){return null}
 const record=JSON.parse(row.body);
 if(record.kind!=='private_flexible_fixture'||record.version!==1||
  record.trip?.kind!=='flexible'||record.trip.id!==row.id||record.trip.revision!==row.revision||
  !revision(record.resultRevision)){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}
 return record;
}
function checkSave(save){
 if(!uuid(save.requestId)||!uuid(save.draftId)||!revision(save.resultRevision)||
  save.tripId!==null||save.baseRevision!==null){throw fail('UNIFIED_FIXTURE_SAVE_INVALID')}
}
function matches(record,save){
 return record!=null&&record.trip.requestId===save.requestId&&record.trip.draftId===save.draftId&&record.resultRevision===save.resultRevision;
}
export function flexibleFixtureAccess(db,{ownerId,clock=Date.now}={}){
 assertMemory(db);
 if(!validOwner(ownerId)){throw fail('UNIFIED_FIXTURE_OWNER_REQUIRED')}
 const attempt=db.prepare("SELECT status,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL");
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const saved=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 function read(id){assertMemory(db);if(!uuid(id)){throw fail('UNIFIED_FIXTURE_RECORD_INVALID')}return decodeSaved(saved.get(ownerId,id))?.trip??null}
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
  insert.run(trip.id,ownerId,trip.revision,JSON.stringify({version:1,kind:'private_flexible_fixture',resultRevision:save.resultRevision,trip}));
  if(mark.run(ownerId,save.requestId,trip.id,save.resultRevision,body.expires_at).changes!==1||
   remove.run(ownerId,save.requestId).changes!==1){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  return trip;
 }
 function saveFirst(save){
  assertMemory(db);checkSave(save);
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock(),row=attempt.get(ownerId,save.requestId);
   if(!Number.isSafeInteger(now)||now<0||!row){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
   const trip=row.status==='saved'?replay(row,save):first(row,save,now);
   db.exec('COMMIT');return trip;
  }catch(error){db.exec('ROLLBACK');throw error}
 }
 return Object.freeze({read,saveFirst});
}
