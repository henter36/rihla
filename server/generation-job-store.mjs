// Internal metadata for the existing owner-scoped generation ledger.
// Short-lived structured drafts are separate from the durable attempt ID.
import {createHash} from 'node:crypto';
import {validateModelFirstCheckpoint} from './research-model-first-checkpoint.mjs';
import {projectDiscoveryCheckpoint} from './research-plan.mjs';
import {projectReviewCheckpoint} from './research-enrich.mjs';
import {projectInspectionCheckpoint} from './generation-inspection-checkpoint.mjs';
import {recoverySnapshot} from './generation-recovery-snapshot.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {projectJourneyProgress,validateJourneyProgressAdvance} from './generation-journey-progress.mjs';
import {initializeGenerationQueue,purgeGenerationQueue,discardGenerationQueue} from './generation-queue-store.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from './generation-draft-snapshot.mjs';
import {referenceDraftSnapshot} from './reference-draft-snapshot.mjs';
import {isNativeReferenceDraft,restoreNativeReferenceDraft,prepareObservedNativeDraft} from './reference-native-snapshot.mjs';
import {restoreWholeReferenceDraft} from './reference-whole-journey-snapshot.mjs';
import {referenceQuestionBody,readReferenceQuestionBody} from './reference-question-body.mjs';
import {referencePartialBody,readReferencePartialBody} from './reference-partial-body.mjs';
import {referenceReviewBody,readReferenceReviewBody} from './reference-review-body.mjs';
const fail=code=>Object.assign(Error(code),{code});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
function requireId(id){if(!uuid(id)){throw fail('GENERATION_ID_INVALID')}}
export function initializeGenerationJobMetadata(db){
 const existing=new Set(db.prepare('PRAGMA table_info(owned_attempts)').all().map(c=>c.name));
 for(const [name,type] of [['input_fingerprint','TEXT'],['result_trip_id','TEXT'],['result_revision','INTEGER'],['result_expires_at','INTEGER'],['journey_progress','TEXT'],['discovery_checkpoint','TEXT'],['discovery_expires_at','INTEGER'],['review_checkpoints','TEXT'],['inspection_checkpoints','TEXT'],['resume_input','TEXT'],['resume_expires_at','INTEGER'],['execution_token','TEXT']]){
  if(!existing.has(name)){db.exec('ALTER TABLE owned_attempts ADD COLUMN '+name+' '+type)}
 }
 db.exec(`CREATE TABLE IF NOT EXISTS owned_generation_drafts(
  owner_id TEXT NOT NULL,id TEXT NOT NULL,expires_at INTEGER NOT NULL,body TEXT NOT NULL,
  PRIMARY KEY(owner_id,id),FOREIGN KEY(owner_id,id) REFERENCES owned_attempts(owner_id,id) ON DELETE CASCADE);
  CREATE INDEX IF NOT EXISTS owned_generation_draft_expiry ON owned_generation_drafts(expires_at);`);
 initializeGenerationQueue(db);
 if(!db.prepare('PRAGMA table_info(owned_generation_drafts)').all().some(c=>c.name==='focused_gap_keys')){db.exec("ALTER TABLE owned_generation_drafts ADD COLUMN focused_gap_keys TEXT NOT NULL DEFAULT '[]'")}
}
export function purgeExpiredGenerationDrafts(db,at){
 if(!time(at)){throw fail('GENERATION_CLOCK_INVALID')}
 purgeGenerationQueue(db,at);
 db.prepare('UPDATE owned_attempts SET discovery_checkpoint=NULL,discovery_expires_at=NULL,review_checkpoints=NULL,inspection_checkpoints=NULL WHERE discovery_expires_at<=?').run(at);
 return db.prepare('DELETE FROM owned_generation_drafts WHERE expires_at<=?').run(at).changes;
}
export function discardRestoredGenerationDrafts(db){
 discardGenerationQueue(db);
 db.exec('UPDATE owned_attempts SET discovery_checkpoint=NULL,discovery_expires_at=NULL,review_checkpoints=NULL,inspection_checkpoints=NULL');
 db.exec('DELETE FROM owned_generation_drafts');
}
// Read within the caller's export transaction: no nested transaction, writes,
// provider calls, or operational fingerprints in the exported projection.
function exportSnapshot(raw){
 if(raw?.version===6)return restoreWholeReferenceDraft(raw);
 return isNativeReferenceDraft(raw)?restoreNativeReferenceDraft(raw):restoreGenerationDraftSnapshot(raw).snapshot;
}
function exportDraftContent(snapshot){
 if(snapshot.version===6)return {journey:snapshot.journey};
 if(isNativeReferenceDraft(snapshot))return {referencePlan:snapshot.referencePlan};
 return {preferences:snapshot.preferences,...(snapshot.discoveryInput?{discoveryInput:snapshot.discoveryInput}:{})};
}
export function generationDraftsForExport(db,ownerId,at){
 if(typeof ownerId!=='string'||!ownerId||!time(at)){throw fail('GENERATION_EXPORT_INVALID')}
 const rows=db.prepare("SELECT a.id,a.result_trip_id,a.result_revision,a.result_expires_at,d.body FROM owned_attempts a JOIN owned_generation_drafts d ON d.owner_id=a.owner_id AND d.id=a.id WHERE a.owner_id=? AND a.status='draft_ready' AND a.input_fingerprint IS NOT NULL AND a.result_expires_at>? AND d.expires_at=a.result_expires_at ORDER BY a.id").all(ownerId,at);
 return rows.map(row=>{
  const raw=JSON.parse(row.body);
  const snapshot=exportSnapshot(raw);
  if(snapshot.trip.id!==row.result_trip_id||snapshot.trip.revision!==row.result_revision){throw fail('GENERATION_LEDGER_CONFLICT')}
  return {requestId:row.id,expiresAt:new Date(row.result_expires_at).toISOString(),trip:snapshot.trip,...exportDraftContent(snapshot)};
 });
}
export function generationInputFingerprint(normalized){
 if(typeof normalized!=='string'||!normalized){throw fail('GENERATION_INPUT_INVALID')}
 return createHash('sha256').update(normalized).digest('hex');
}
const fingerprint=body=>createHash('sha256').update(body).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function observedFixtureClaim(reportText,evidenceText){
 if(typeof reportText!=='string'||typeof evidenceText!=='string'){throw fail('GENERATION_INPUT_INVALID')}
 return JSON.stringify({kind:'observed_reference_fixture',reportSha256:fingerprint(reportText),evidenceSha256:fingerprint(evidenceText)});
}
function onlyResearchAdded(old,next){
 const {records:previous}=old,{records}=next;
 const unchanged=x=>Object.fromEntries(Object.entries(x).filter(([key])=>!['records','verificationEvidence'].includes(key)));
 return same(unchanged(old),unchanged(next))&&records.length>previous.length&&previous.every((c,i)=>same(c,records[i]));
}
function view(row,now){
 if(!row)return null;
 const resultAvailable=row.status==='draft_ready'&&row.has_body===1&&row.result_expires_at>now&&uuid(row.result_trip_id);
 return {requestId:row.id,status:row.status,createdAt:row.created_at,managed:row.input_fingerprint!==null,...(resultAvailable?{draftTripId:row.result_trip_id,draftRevision:row.result_revision,expiresAt:row.result_expires_at}:{}),...(row.status==='saved'&&uuid(row.result_trip_id)?{savedTripId:row.result_trip_id}:{})};
}
export function generationJobAccess(db,ownerId,{clock=Date.now,referenceFixtures=false}={}){
 const rowFor=db.prepare('SELECT id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at,EXISTS(SELECT 1 FROM owned_generation_drafts d WHERE d.owner_id=owned_attempts.owner_id AND d.id=owned_attempts.id) AS has_body FROM owned_attempts WHERE owner_id=? AND id=?');
 const progressFor=db.prepare("SELECT journey_progress FROM owned_attempts WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint IS NOT NULL AND execution_token IS ? AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const putProgress=db.prepare("UPDATE owned_attempts SET journey_progress=? WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint IS NOT NULL");
 const discoveryFor=db.prepare("SELECT discovery_checkpoint,review_checkpoints,inspection_checkpoints FROM owned_attempts WHERE owner_id=? AND id=? AND status='started' AND discovery_expires_at>?");
 const putDiscovery=db.prepare("UPDATE owned_attempts SET discovery_checkpoint=?,discovery_expires_at=? WHERE owner_id=? AND id=? AND status='started' AND discovery_checkpoint IS NULL AND created_at+?>?");
 const putReviews=db.prepare("UPDATE owned_attempts SET review_checkpoints=? WHERE owner_id=? AND id=? AND status='started' AND discovery_expires_at>?");
 const putInspections=db.prepare("UPDATE owned_attempts SET inspection_checkpoints=? WHERE owner_id=? AND id=? AND status='started' AND discovery_expires_at>?");
 const clearDiscovery=db.prepare("UPDATE owned_attempts SET discovery_checkpoint=NULL,discovery_expires_at=NULL,review_checkpoints=NULL,inspection_checkpoints=NULL WHERE owner_id=? AND id=?");
 const recoveryFor=db.prepare("SELECT resume_input,input_fingerprint,execution_token,journey_progress,discovery_checkpoint,discovery_expires_at,review_checkpoints,inspection_checkpoints FROM owned_attempts WHERE owner_id=? AND id=? AND status='started' AND resume_input IS NOT NULL AND resume_expires_at>? AND execution_token IS NOT NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const readProgress=db.prepare('SELECT journey_progress FROM owned_attempts WHERE owner_id=? AND id=?');
 const insert=db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint) VALUES(?,?,?,'started',?)");
 const bodyFor=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const putBody=db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 const purge=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND expires_at<=?');
 const advance=db.prepare("UPDATE owned_attempts SET result_revision=? WHERE owner_id=? AND id=? AND status='draft_ready' AND input_fingerprint IS NOT NULL AND result_trip_id=? AND result_revision=? AND result_expires_at>?");
 const replaceBody=db.prepare('UPDATE owned_generation_drafts SET body=? WHERE owner_id=? AND id=? AND expires_at=?');
 const gapKeys=db.prepare('SELECT focused_gap_keys FROM owned_generation_drafts WHERE owner_id=? AND id=? AND expires_at=?');
 const saveGapKeys=db.prepare('UPDATE owned_generation_drafts SET focused_gap_keys=? WHERE owner_id=? AND id=? AND expires_at=?');
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_attempts WHERE owner_id=?');
 const finish=db.prepare("UPDATE owned_attempts SET status='draft_ready',result_trip_id=?,result_revision=?,result_expires_at=?,resume_input=NULL,resume_expires_at=NULL,execution_token=NULL WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint IS NOT NULL AND execution_token IS ? AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const finishQuestion=referenceFixtures===true?db.prepare("UPDATE owned_attempts SET status='blocked',resume_input=NULL,resume_expires_at=NULL,execution_token=NULL WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint IS NOT NULL AND execution_token IS NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)"):null;
 function checkedClock(){const at=clock();if(!time(at)){throw fail('GENERATION_CLOCK_INVALID')}return at}
 function claim(id,normalized){
  requireId(id);
  const at=checkedClock(),fingerprint=generationInputFingerprint(normalized);
  db.exec('BEGIN IMMEDIATE');
  try{
   purge.run(ownerId,at);
   const row=rowFor.get(ownerId,id);
   if(row){
    if(row.input_fingerprint===null){throw fail('GENERATION_ATTEMPT_ALREADY_RECORDED')}
    if(row.input_fingerprint!==fingerprint){throw fail('GENERATION_REQUEST_ID_REUSED')}
    db.exec('COMMIT');return {created:false,job:view(row,at)};
   }
   if(Number(count.get(ownerId).n)>=10000){throw fail('GENERATION_LEDGER_CAPACITY')}
   insert.run(ownerId,id,at,fingerprint);
   const job=view(rowFor.get(ownerId,id),at);
   db.exec('COMMIT');return {created:true,job};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function complete(id,{tripId,revision,expiresAt,draft,terminalProgress,executionToken=null}={},referenceFixture=false,observedInput=null){
  requireId(id);const now=checkedClock();
  if(!uuid(tripId)||!Number.isSafeInteger(revision)||revision<1||!time(expiresAt)||expiresAt<=now){throw fail('GENERATION_RESULT_INVALID')}
  let snapshot;
  if(observedInput!==null){snapshot=prepareObservedNativeDraft({tripId,revision,...observedInput,now:new Date(now).toISOString()})}
  else{snapshot=referenceFixture?referenceDraftSnapshot({tripId,revision,referencePlan:draft?.referencePlan}):generationDraftSnapshot(draft)}
  if(snapshot.trip.id!==tripId||snapshot.trip.revision!==revision){throw fail('GENERATION_RESULT_INVALID')}
  const body=JSON.stringify(snapshot);
  const terminal=terminalProgress===undefined?null:projectJourneyProgress(terminalProgress);
  if(terminal&&terminal.status!=='completed'){throw fail('GENERATION_PROGRESS_INVALID')}
  db.exec('BEGIN IMMEDIATE');
  try{
   if(terminal)writeProgress(id,terminal,executionToken);
   if(finish.run(tripId,revision,expiresAt,ownerId,id,executionToken).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   putBody.run(ownerId,id,expiresAt,body);
   clearDiscovery.run(ownerId,id);
   const job=view(rowFor.get(ownerId,id),now);
   db.exec('COMMIT');return {...job,snapshotFingerprint:fingerprint(body)};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 // An accepted edit must be durable before the coordinator publishes it.
 // Concurrent processes can never replace a newer revision with an old one.
 function updateDraft(id,baseRevision,draft,expectedFingerprint){
  requireId(id);const now=checkedClock(),snapshot=generationDraftSnapshot(draft);
  if(!Number.isSafeInteger(baseRevision)||baseRevision<1||!Number.isSafeInteger(baseRevision+1)||snapshot.trip.revision!==baseRevision+1){throw fail('GENERATION_EDIT_STALE')}
  const body=JSON.stringify(snapshot);
  db.exec('BEGIN IMMEDIATE');
  try{
   const job=view(rowFor.get(ownerId,id),now);
   if(!job?.draftTripId||job.draftTripId!==snapshot.trip.id||job.draftRevision!==baseRevision){throw fail('GENERATION_EDIT_STALE')}
   const previous=checkedBody(id,job,expectedFingerprint);
   if(isNativeReferenceDraft(JSON.parse(previous.body))){throw fail('REFERENCE_DRAFT_REQUIRES_REFERENCE_READER')}
   if(advance.run(snapshot.trip.revision,ownerId,id,job.draftTripId,baseRevision,now).changes!==1){throw fail('GENERATION_EDIT_STALE')}
   if(replaceBody.run(body,ownerId,id,job.expiresAt).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   const next=view(rowFor.get(ownerId,id),now);
   db.exec('COMMIT');return {...next,snapshotFingerprint:fingerprint(body)};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 // Claim before contacting the provider. Only the fingerprint of the same
 // public gap is retained; the original draft lifetime is unchanged.
 function claimFocusedGap(id,baseRevision,key){
  requireId(id);const now=checkedClock();
  if(!Number.isSafeInteger(baseRevision)||baseRevision<1||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)){throw fail('GENERATION_FOCUSED_GAP_INVALID')}
  db.exec('BEGIN IMMEDIATE');
  try{
   const job=view(rowFor.get(ownerId,id),now);
   if(!job?.draftTripId||job.draftRevision!==baseRevision){throw fail('GENERATION_EDIT_STALE')}
   const stored=bodyFor.get(ownerId,id);
   if(!stored||isNativeReferenceDraft(JSON.parse(stored.body))){throw fail('REFERENCE_DRAFT_REQUIRES_REFERENCE_READER')}
   const row=gapKeys.get(ownerId,id,job.expiresAt);
   if(!row){throw fail('GENERATION_LEDGER_CONFLICT')}
   const keys=JSON.parse(row.focused_gap_keys);
   if(!Array.isArray(keys)||keys.some(x=>typeof x!=='string'||!/^[a-f0-9]{64}$/.test(x))){throw fail('GENERATION_LEDGER_CONFLICT')}
   if(keys.includes(key)){db.exec('COMMIT');return false}
   if(saveGapKeys.run(JSON.stringify([...keys,key]),ownerId,id,job.expiresAt).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   db.exec('COMMIT');return true;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function checkedBody(id,job,expectedFingerprint){
  const stored=bodyFor.get(ownerId,id);
  if(!stored||stored.expires_at!==job.expiresAt){throw fail('GENERATION_LEDGER_CONFLICT')}
  if(fingerprint(stored.body)!==expectedFingerprint){throw fail('GENERATION_EDIT_STALE')}
  return stored;
 }
 // New candidates are not a traveler edit. Keep the itinerary revision
 // unchanged, but compare the exact prior snapshot to prevent lost updates.
 function checkpointFocused(id,baseRevision,key,draft,expectedFingerprint){
  requireId(id);const now=checkedClock(),snapshot=generationDraftSnapshot(draft),body=JSON.stringify(snapshot);
  db.exec('BEGIN IMMEDIATE');
  try{
   const job=view(rowFor.get(ownerId,id),now);
   if(!job?.draftTripId||job.draftTripId!==snapshot.trip.id||job.draftRevision!==baseRevision||snapshot.trip.revision!==baseRevision){throw fail('GENERATION_EDIT_STALE')}
   const stored=checkedBody(id,job,expectedFingerprint);
   if(isNativeReferenceDraft(JSON.parse(stored.body))){throw fail('REFERENCE_DRAFT_REQUIRES_REFERENCE_READER')}
   const keys=JSON.parse(gapKeys.get(ownerId,id,job.expiresAt).focused_gap_keys);
   if(!keys.includes(key)||!onlyResearchAdded(JSON.parse(stored.body),snapshot)){throw fail('GENERATION_FOCUSED_RESULT_INVALID')}
   if(replaceBody.run(body,ownerId,id,job.expiresAt).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   db.exec('COMMIT');return fingerprint(body);
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function readDraftRow(id,now){
  db.exec('BEGIN IMMEDIATE');
  try{
   purge.run(ownerId,now);
   const job=view(rowFor.get(ownerId,id),now);
   if(!job?.draftTripId){db.exec('COMMIT');return null}
   const stored=bodyFor.get(ownerId,id);
   if(!stored||stored.expires_at!==job.expiresAt){throw fail('GENERATION_LEDGER_CONFLICT')}
   db.exec('COMMIT');return {job,stored};
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function readDraft(id){
  requireId(id);
  const row=readDraftRow(id,checkedClock());
  if(!row)return null;
  const {job,stored}=row,raw=JSON.parse(stored.body);
  if(isNativeReferenceDraft(raw)){throw fail('REFERENCE_DRAFT_REQUIRES_REFERENCE_READER')}
  const restored=restoreGenerationDraftSnapshot(raw);
  if(restored.snapshot.trip.id!==job.draftTripId||restored.snapshot.trip.revision!==job.draftRevision){throw fail('GENERATION_LEDGER_CONFLICT')}
  return {job,...restored,snapshotFingerprint:fingerprint(stored.body)};
 }
 function readReferenceFixture(id){
  requireId(id);
  const row=readDraftRow(id,checkedClock());
  if(!row)return null;
  const {job,stored}=row,snapshot=restoreNativeReferenceDraft(JSON.parse(stored.body));
  if(snapshot.trip.id!==job.draftTripId||snapshot.trip.revision!==job.draftRevision){throw fail('GENERATION_LEDGER_CONFLICT')}
  return {job,snapshot,snapshotFingerprint:fingerprint(stored.body)};
 }
 // A question is a short-lived result, not a trip or a resumable provider call.
 function completeReferenceNonfinal(id,body,expiresAt){
  requireId(id);
  const now=checkedClock();
  if(!time(expiresAt)||expiresAt<=now){throw fail('GENERATION_RESULT_INVALID')}
  db.exec('BEGIN IMMEDIATE');
  try{
   const job=rowFor.get(ownerId,id);
   if(!job||expiresAt>job.created_at+GENERATION_LIMITS.ttlMinutes*60000||
    finishQuestion.run(ownerId,id).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   putBody.run(ownerId,id,expiresAt,body);
   clearDiscovery.run(ownerId,id);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function readReferenceNonfinal(id){
  requireId(id);
  const at=checkedClock();
  const row=db.prepare("SELECT d.body FROM owned_generation_drafts d JOIN owned_attempts a ON a.owner_id=d.owner_id AND a.id=d.id WHERE d.owner_id=? AND d.id=? AND a.status='blocked' AND a.input_fingerprint IS NOT NULL AND d.expires_at>?").get(ownerId,id,at);
  if(!row){return null}
  const body=JSON.parse(row.body);
  if(body.kind==='reference_review_fixture'){return readReferenceReviewBody(body)}
  return body.kind==='reference_partial_fixture'?readReferencePartialBody(body):readReferenceQuestionBody(body);
 }
 function writeProgress(id,next,executionToken=null){
  const row=progressFor.get(ownerId,id,executionToken);
  if(!row){throw fail('GENERATION_LEDGER_CONFLICT')}
  validateJourneyProgressAdvance(row.journey_progress?JSON.parse(row.journey_progress):null,next);
  if(putProgress.run(JSON.stringify(next),ownerId,id).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
 }
 function checkpointProgress(id,state,{captureDiscovery=false,executionToken=null}={}){
  requireId(id);
  const next=projectJourneyProgress(state);
  if(next.status==='completed'){throw fail('GENERATION_PROGRESS_INVALID')}
  db.exec('BEGIN IMMEDIATE');
  try{
   writeProgress(id,next,executionToken);
   if(captureDiscovery){checkpointDiscovery(id,state);checkpointReviews(id,state);checkpointInspections(id,state)}
   db.exec('COMMIT');return next;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 function checkpointDiscovery(id,state){
  const stage=state.stages['provider:discovery'];
  if(stage?.status!=='completed')return;
  const now=checkedClock(),job=rowFor.get(ownerId,id),ttl=GENERATION_LIMITS.ttlMinutes*60000,expiresAt=job.created_at+ttl;
  if(expiresAt<=now||discoveryFor.get(ownerId,id,now))return;
  const checkpoint=state.researchStrategy==='model_first'
   ?validateModelFirstCheckpoint(stage.value,state.input,{modelBudgetProfile:state.modelBudgetProfile,modelFirstDefinition:state.modelFirstDefinition,consultedSourceFallback:state.consultedSourceFallback===true,hosts:new Set(state.hosts)})
   :projectDiscoveryCheckpoint(stage.value,state.input,{modelBudgetProfile:state.modelBudgetProfile});
  putDiscovery.run(JSON.stringify(checkpoint),expiresAt,ownerId,id,ttl,now);
 }
 function checkpointReviews(id,state){
  const now=checkedClock(),row=discoveryFor.get(ownerId,id,now);
  if(!row)return;
  const reviews=row.review_checkpoints?JSON.parse(row.review_checkpoints):{};
  const stages=state.stages;
  const targetIds=new Set(state.criticalReviewTargetIds??[]);
  const criticalCards=[...(stages.review_primary?.value?.cards??[]),...(stages.review_supplement?.value?.cards??[])].filter(c=>targetIds.has(c.id));
  const candidates=[['provider:primary_review',stages.extract_local?.value?.cards],['provider:supplement_review',stages.discover_supplement?.value?.supplementalCandidates],['provider:critical_review',criticalCards]];
  const supplement=stages['provider:supplement_discovery'];
  let changed=false;
  if(supplement?.status==='completed'&&!Object.hasOwn(reviews,'provider:supplement_discovery')){
   reviews['provider:supplement_discovery']=projectDiscoveryCheckpoint(supplement.value,state.input,{allowEmpty:true,modelBudgetProfile:state.modelBudgetProfile});
   changed=true;
  }
  for(const [name,cards] of candidates){
   const step=stages[name];
   if(step?.status!=='completed'||Object.hasOwn(reviews,name))continue;
   if(!Array.isArray(cards)||(name==='provider:critical_review'&&(!targetIds.size||cards.length!==targetIds.size))){throw fail('GENERATION_PROGRESS_INVALID')}
   reviews[name]=projectReviewCheckpoint(step.value,cards,state.input);
   changed=true;
  }
  if(changed&&putReviews.run(JSON.stringify(reviews),ownerId,id,now).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
 }
 function checkpointInspections(id,state){
  const now=checkedClock(),row=discoveryFor.get(ownerId,id,now);
  if(!row)return;
  const inspections=row.inspection_checkpoints?JSON.parse(row.inspection_checkpoints):{};
  let changed=false;
  for(const name of ['inspect_primary','inspect_supplement','inspect_critical']){
   const step=state.stages[name];
   if(step?.status!=='completed'||Object.hasOwn(inspections,name))continue;
   inspections[name]=projectInspectionCheckpoint(step.value,new Set(state.hosts));
   changed=true;
  }
  if(changed&&putInspections.run(JSON.stringify(inspections),ownerId,id,now).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
 }
 return Object.freeze({
  readGenerationRecoverySnapshot:id=>{
   requireId(id);const at=checkedClock();
   return recoverySnapshot(recoveryFor.get(ownerId,id,at),id,at);
  },
  readGenerationInspections:id=>{requireId(id);const row=discoveryFor.get(ownerId,id,checkedClock());return row?.inspection_checkpoints?JSON.parse(row.inspection_checkpoints):null},
  readGenerationReviews:id=>{requireId(id);const row=discoveryFor.get(ownerId,id,checkedClock());return row?.review_checkpoints?JSON.parse(row.review_checkpoints):null},
  readGenerationDiscovery:id=>{requireId(id);const row=discoveryFor.get(ownerId,id,checkedClock());return row?JSON.parse(row.discovery_checkpoint):null},
  checkpointGenerationProgress:checkpointProgress,
  readGenerationProgress:id=>{requireId(id);const row=readProgress.get(ownerId,id);return row?.journey_progress?JSON.parse(row.journey_progress):null},
  claimGenerationJob:claim,
  readGenerationJob:id=>{requireId(id);const at=checkedClock();purge.run(ownerId,at);return view(rowFor.get(ownerId,id),at)},
  readGenerationDraft:readDraft,
  updateGenerationDraft:updateDraft,
  claimGenerationFocusedGap:claimFocusedGap,
  checkpointGenerationFocusedResult:checkpointFocused,
  completeGenerationJob:(id,options)=>complete(id,options),
  ...(referenceFixtures===true?{claimObservedReferenceFixture:(id,{reportText,evidenceText}={})=>claim(id,observedFixtureClaim(reportText,evidenceText)),completeObservedReferenceFixture:(id,{tripId,revision,reportText,evidenceText}={})=>{
   requireId(id);const job=rowFor.get(ownerId,id);
   if(!job||job.status!=='started'||job.input_fingerprint!==generationInputFingerprint(observedFixtureClaim(reportText,evidenceText))){throw fail('GENERATION_LEDGER_CONFLICT')}
   return complete(id,{tripId,revision,expiresAt:job.created_at+GENERATION_LIMITS.ttlMinutes*60000},true,{reportText,evidenceText});
  },completeReferenceGenerationFixture:(id,options)=>complete(id,options,true),readReferenceGenerationFixture:readReferenceFixture,completeReferenceQuestionFixture:(id,{question,expiresAt})=>completeReferenceNonfinal(id,JSON.stringify(referenceQuestionBody(question)),expiresAt),completeReferencePartialFixture:(id,{partial,expiresAt})=>completeReferenceNonfinal(id,JSON.stringify(referencePartialBody(partial)),expiresAt),completeReferenceReviewFixture:(id,{review,expiresAt})=>completeReferenceNonfinal(id,JSON.stringify(referenceReviewBody(review)),expiresAt),readReferenceQuestionFixture:readReferenceNonfinal}:{})
 });
}
