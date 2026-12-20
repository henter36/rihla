// #598 first-save transaction proof, only on isolated synthetic memory DBs.
// Never register in HTTP or write to a native/shared trip store. Owner scope,
// independent request/appointment identity and evidence decisions are supplied
// by the synthetic host. No dispatch, booking, repair or conversion to V2.
import {createHash} from 'node:crypto';
import {assertUnifiedFixtureDatabase} from './unified-fixture-database.mjs';
import {matchesUnifiedFixtureShape} from './unified-saved-fixture-reader.mjs';
import {inspectDatedDestinationSnapshot} from './unified-dated-destination-diagnostics.mjs';
import {inspectDatedDestinationTimeConsistency} from './reference-whole-journey-diagnostics.mjs';
import {matchFirstDatedSave} from './unified-dated-save-match.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const invalid=()=>fail('DATED_FIXTURE_RECORD_INVALID');
const stale=()=>fail('DATED_FIXTURE_SAVE_STALE');
const review=()=>fail('DATED_FIXTURE_REVIEW_REQUIRED');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const shape=value=>matchesUnifiedFixtureShape('UnifiedDatedDestinationSnapshotProposed',value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
function parse(body){
 try{return JSON.parse(body)}catch{throw invalid()}
}
function decodeSaved(row){
 if(!row)return null;
 const envelope=parse(row.body);
 if(envelope==null){throw invalid()}
 const snapshot=envelope.snapshot;
 if(Object.keys(envelope).length!==4||envelope.kind!=='private_dated_destination_fixture'||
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
 return JSON.stringify({kind:'private_dated_destination_fixture',version:1,contentSha256:digest(saved),snapshot:saved});
}
function checkContext(snapshot,context,assertEvidence,ownerId){
 if(!context||!matchesUnifiedFixtureShape('UnifiedTripRequestProposed',context.request)||
  context.request.tripId!==null||context.request.baseRevision!==null){throw review()}
 if(inspectDatedDestinationSnapshot(snapshot,context).length||
  inspectDatedDestinationTimeConsistency(snapshot.journey).issues.length){throw review()}
 // This is an independently supplied fixture decision, not source verification
 // by the store; a source name in the model output alone is not evidence.
 if(assertEvidence({ownerId,snapshot:structuredClone(snapshot)})!==true){throw review()}
}
export function datedFixtureAccess(db,{ownerId,clock=Date.now,assertAccess,readAuthorizedContext,assertEvidence}={}){
 assertUnifiedFixtureDatabase(db);
 if(typeof ownerId!=='string'||!ownerId.trim()||
  [assertAccess,readAuthorizedContext,assertEvidence].some(fn=>typeof fn!=='function')){
  throw fail('DATED_FIXTURE_SCOPE_REQUIRED');
 }
 const assertStorage=()=>assertUnifiedFixtureDatabase(db);
 const attempt=db.prepare('SELECT status,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=? AND input_fingerprint IS NOT NULL');
 const draft=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const saved=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 function authorized(requestId,tripId){
  if(assertAccess({ownerId,requestId,tripId})!==true){throw fail('DATED_FIXTURE_SCOPE_REQUIRED')}
 }
 function read(tripId){
  assertStorage();
  if(!uuid(tripId)){throw invalid()}
  const snapshot=decodeSaved(saved.get(ownerId,tripId));
  if(snapshot){authorized(snapshot.requestId,tripId)}
  return snapshot;
 }
 function match(snapshot,command){
  const proof=matchFirstDatedSave({ownerId,previewRow:{ownerId,snapshot},command});
  if(!proof){throw stale()}
  return proof;
 }
 function replay(row,command){
  const snapshot=decodeSaved(saved.get(ownerId,row.result_trip_id));
  if(!snapshot){throw stale()}
  const proof=match({...snapshot,status:'preview'},command);
  if(!proof.matchesReadback({ownerId,snapshot})){throw stale()}
  return snapshot;
 }
 function first(row,command,now){
  const body=draft.get(ownerId,command.requestId);
  if(row.status!=='draft_ready'||!body||row.result_revision!==command.resultRevision||
   body.expires_at!==row.result_expires_at||body.expires_at<=now){throw stale()}
  const preview=decodePreview(body.body),proof=match(preview,command);
  if(proof.tripId!==row.result_trip_id||proof.revision!==row.result_revision){throw stale()}
  const context=readAuthorizedContext({ownerId,requestId:command.requestId,tripId:proof.tripId});
  checkContext(preview,context,assertEvidence,ownerId);
  insert.run(proof.tripId,ownerId,proof.revision,saveEnvelope(preview));
  if(mark.run(ownerId,command.requestId,proof.tripId,proof.revision,body.expires_at).changes!==1||
   remove.run(ownerId,command.requestId).changes!==1){throw stale()}
  const snapshot=decodeSaved(saved.get(ownerId,proof.tripId));
  if(!proof.matchesReadback({ownerId,snapshot})){throw invalid()}
  return snapshot;
 }
 function saveFirst(command){
  assertStorage();checkCommand(command);
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock(),row=attempt.get(ownerId,command.requestId);
   if(!Number.isSafeInteger(now)||now<0||!row){throw stale()}
   authorized(command.requestId,row.result_trip_id);
   const snapshot=row.status==='saved'?replay(row,command):first(row,command,now);
   db.exec('COMMIT');return snapshot;
  }catch(error){db.exec('ROLLBACK');throw error}
 }
 return Object.freeze({read,saveFirst});
}
