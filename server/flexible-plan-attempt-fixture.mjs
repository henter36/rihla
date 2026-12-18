// Isolated attempt ledger adapter for the flexible fixture. Uses the same
// owned_attempts / owned_generation_drafts as the approved save proof (#608).
// No public route. Only the explicit background restart proof can use a
// dedicated synthetic persistent ledger; all other hosts remain in-memory.
import {isDeepStrictEqual} from 'node:util';
import {createHash,randomUUID} from 'node:crypto';
import {generationJobAccess,generationInputFingerprint} from './generation-job-store.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {approvedFlexibleFixtureContext,runFlexiblePlanJourneyFixture} from './flexible-plan-journey-fixture.mjs';
import {inspectUnifiedRequest} from './unified-trip-diagnostics.mjs';
import {readUnifiedSavedFixture} from './unified-saved-fixture-reader.mjs';
import {flexibleFixtureAccess} from './unified-flexible-fixture-store.mjs';
import {runFlexiblePublicPilot} from './flexible-pilot-runner.mjs';
import {readFlexiblePublicPilotOutcome} from './flexible-pilot-recovery.mjs';
import {assertUnifiedFixtureDatabase} from './unified-fixture-database.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function checkRequest(request){
 if(request?.intent!=='plan'||!uuid(request.requestId)||request.tripId!==null||
  request.baseRevision!==null||(request.draftId!==null&&!uuid(request.draftId))||
  (request.timing.startDate!==null&&request.timing.endDate!==null)||inspectUnifiedRequest(request).length){
  throw fail('FLEXIBLE_REQUEST_REVIEW_REQUIRED');
 }
}
function claimInput(request,modelInput,taskVersion){
 return JSON.stringify({kind:'unified_flexible_fixture',request,modelInput,
  definition:flexiblePlanTaskDefinition(taskVersion).fingerprint});
}
export function flexibleFixtureAttemptAccess(db,{ownerId,clock=Date.now,fetcher,readAuthorizedContext,readObservations,taskVersion=1}={}){
 if(typeof readObservations!=='function'||typeof fetcher!=='function'||fetcher===globalThis.fetch){throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED')}
 return attemptAccess(db,{ownerId,clock,readAuthorizedContext,taskVersion,resolve:({snapshot,modelInput,draftId})=>
  runFlexiblePlanJourneyFixture({request:snapshot,draftId,revision:1,readAuthorizedContext,fetcher,readObservations,expectedModelInput:modelInput,taskVersion})});
}
// Acceptance only: use the real pilot admission/runner/recovery with a fake
// metered provider. Native fetch remains forbidden on this review host.
export function flexiblePilotReviewAttemptAccess(db,{ownerId,clock=Date.now,readAuthorizedContext,env,rateCard,approval,fetcher,ledger}={}){
 if(typeof fetcher!=='function'||fetcher===globalThis.fetch||!ledger){throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED')}
 const settings={env:{...env},rateCard:structuredClone(rateCard),approval:structuredClone(approval)};
 const lookup=request=>readFlexiblePublicPilotOutcome({...settings,request,readAuthorizedContext,testOnly:true});
 const resolve=({snapshot,modelInput,draftId})=>runFlexiblePublicPilot({...settings,modelInput,fetcher,ledger,
  attemptBinding:{requestId:snapshot.requestId,draftId}});
 return attemptAccess(db,{ownerId,clock,readAuthorizedContext,taskVersion:2,resolve,lookup});
}
// Provider-only isolated pilot. The operator-owned host validates approval
// before constructing this access. The runner rechecks it before dispatch.
export function flexiblePilotProviderAttemptAccess(db,{ownerId,clock=Date.now,readAuthorizedContext,env,rateCard,approval}={}){
 const settings={env:{...env},rateCard:structuredClone(rateCard),approval:structuredClone(approval)};
 const lookup=request=>readFlexiblePublicPilotOutcome({...settings,request,readAuthorizedContext,testOnly:false});
 const resolve=({snapshot,modelInput,draftId})=>runFlexiblePublicPilot({...settings,modelInput,
  attemptBinding:{requestId:snapshot.requestId,draftId}});
 return attemptAccess(db,{ownerId,clock,readAuthorizedContext,taskVersion:2,resolve,lookup});
}
// Offline #598 integration proof: the background journal owns only the
// synthetic provider receipt; the existing attempt/store publishes and saves.
// No HTTP status or current/proposed contract is changed in this slice.
export function flexibleBackgroundProofAttemptAccess(db,{ownerId,clock=Date.now,readAuthorizedContext,background,testOnly=false}={}){
 if(testOnly!==true||typeof background?.start!=='function'||typeof background.recoverExisting!=='function'){
  throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED');
 }
 const lookup=request=>{
  const result=background.recoverExisting(request);
  if(!result){return null}
  if(result.status==='completed'){
   return {status:result.outcome.kind==='clarification'?'clarification':'draft_ready',requestId:request.requestId,outcome:result.outcome};
  }
  // Preserve the current fixture envelope. A future approved progress
  // contract will distinguish known pending from a genuinely unknown outcome.
  const unavailable=['unavailable','failed','cancelled','incomplete'].includes(result.status);
  return {status:unavailable?'unavailable':'unknown_outcome',requestId:request.requestId,outcome:null};
 };
 return attemptAccess(db,{ownerId,clock,readAuthorizedContext,taskVersion:2,lookup,backgroundProof:true,
  resolve:({snapshot,draftId})=>background.start(snapshot,draftId)});
}
function attemptAccess(db,{ownerId,clock,readAuthorizedContext,taskVersion,resolve,lookup,backgroundProof=false}){
 const assertStorage=()=>assertUnifiedFixtureDatabase(db,{backgroundProof,ownerId});
 assertStorage();
 if(typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)||
  typeof readAuthorizedContext!=='function'){throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED')}
 const jobs=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const get=db.prepare('SELECT status,input_fingerprint,result_trip_id,result_revision,result_expires_at,created_at FROM owned_attempts WHERE owner_id=? AND id=?');
 // Private to this fixture adapter. A digest detects a changed draft,
 // not a writer capable of replacing both records.
 db.exec(`CREATE TABLE IF NOT EXISTS flexible_fixture_publications(
  owner_id TEXT NOT NULL,id TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(owner_id,id),
  FOREIGN KEY(owner_id,id) REFERENCES owned_generation_drafts(owner_id,id) ON DELETE CASCADE)`);
 const record=db.prepare('INSERT INTO flexible_fixture_publications(owner_id,id,digest) VALUES(?,?,?)');
 const publication=db.prepare('SELECT digest FROM flexible_fixture_publications WHERE owner_id=? AND id=?');
 function digest(id,status,tripId,revision,expiresAt,body){
  return createHash('sha256').update(JSON.stringify([ownerId,id,status,tripId,revision,expiresAt,body])).digest('hex');
 }
 const getBody=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const finish=db.prepare("UPDATE owned_attempts SET status=?,result_trip_id=?,result_revision=?,result_expires_at=? WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint=? AND execution_token IS NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const put=db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 function recoverMissing(request){
  // A restarted review host has lost its in-memory trip ledger. A durable
  // reservation forbids another dispatch; do not invent a saved trip.
  const prior=lookup?.(request);
  return prior?{status:prior.status==='unknown_outcome'?'unknown_outcome':'unavailable',requestId:request.requestId}:null;
 }
 function recoverStarted(request,normalized,row){
  if(lookup&&row.status==='started'){
   const result=lookup(request),expiresAt=row.created_at+GENERATION_LIMITS.ttlMinutes*60000;
   if(expiresAt<=clock()){return {status:'unavailable',requestId:request.requestId}}
   if(result?.outcome){return publish(request,normalized,result.outcome,expiresAt)}
   if(result){return result}
  }
  return {status:'unknown_outcome',requestId:request.requestId};
 }
 function recoverPublished(request,row){
  const stored=getBody.get(ownerId,request.requestId);
  if(!stored||stored.expires_at!==row.result_expires_at||stored.expires_at<=clock()){
   return {status:'unavailable',requestId:request.requestId};
  }
  const expected=publication.get(ownerId,request.requestId);
  if(expected?.digest!==digest(request.requestId,row.status,row.result_trip_id,row.result_revision,stored.expires_at,stored.body)){
   throw fail('FLEXIBLE_FIXTURE_PUBLICATION_INVALID');
  }
  const body=JSON.parse(stored.body),outcome=body.outcome;
  if(body.kind!=='unified_flexible_fixture'||body.version!==1||outcome==null||
   !isDeepStrictEqual(body.request,{...request,authorizationRef:null})||outcome.requestId!==request.requestId||
   !uuid(outcome.draftId)||(request.draftId!==null&&outcome.draftId!==request.draftId)||
   outcome.revision!==row.result_revision||outcome.kind!==(row.status==='blocked'?'clarification':'flexible')||
   (row.status==='draft_ready'&&!uuid(row.result_trip_id))){
   throw fail('GENERATION_LEDGER_CONFLICT');
  }
  return {status:row.status==='blocked'?'clarification':'draft_ready',tripId:row.result_trip_id,outcome};
 }
 function matchesCreation(record,request){
  if(!record){return false}
  if(record.version===1){return record.trip.requestId===request.requestId}
  const conversion=get.get(ownerId,record.trip.requestId);
  return record.creationRequestId===request.requestId&&conversion?.status==='saved'&&
   conversion.result_trip_id===record.trip.id&&conversion.result_revision===null;
 }
 function recoverSaved(request,id){
  const row=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,id);
  let record;
  try{record=readUnifiedSavedFixture(row)}
  catch(error){
   if(error.code==='UNIFIED_SAVED_RECORD_INVALID'){throw fail('GENERATION_LEDGER_CONFLICT')}
   throw error;
  }
  const trip=record?.trip;
  if(!trip||!matchesCreation(record,request)||(request.draftId!==null&&trip.draftId!==request.draftId)||
   !isDeepStrictEqual(trip.context,request.context)){
   throw fail('GENERATION_LEDGER_CONFLICT');
  }
  return {status:'saved',tripId:trip.id};
 }
 function recover(request,normalized){
  const row=get.get(ownerId,request.requestId);
  if(!row){return recoverMissing(request)}
  if(row.input_fingerprint!==generationInputFingerprint(normalized)){throw fail('GENERATION_REQUEST_ID_REUSED')}
  if(row.status==='saved'){return recoverSaved(request,row.result_trip_id)}
  if(!['draft_ready','blocked'].includes(row.status)){return recoverStarted(request,normalized,row)}
  return recoverPublished(request,row);
 }
 function publish(request,normalized,outcome,expiresAt){
  assertStorage();
  const status=outcome.kind==='flexible'?'draft_ready':'blocked';
  const tripId=status==='draft_ready'?randomUUID():null;
  const privateRequest={...request,authorizationRef:null};
  db.exec('BEGIN IMMEDIATE');
  try{
   if(expiresAt<=clock()||finish.run(status,tripId,outcome.revision,expiresAt,ownerId,request.requestId,
    generationInputFingerprint(normalized)).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   const body=JSON.stringify({kind:'unified_flexible_fixture',version:1,request:privateRequest,outcome});
   put.run(ownerId,request.requestId,expiresAt,body);
   record.run(ownerId,request.requestId,digest(request.requestId,status,tripId,outcome.revision,expiresAt,body));
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error}
  return recover(request,normalized);
 }
 function context(request){
  assertStorage();checkRequest(request);
  const snapshot=structuredClone(request),modelInput=approvedFlexibleFixtureContext(snapshot,readAuthorizedContext);
  return {snapshot,modelInput,normalized:claimInput(snapshot,modelInput,taskVersion)};
 }
 async function start(request){
  const {snapshot,modelInput,normalized}=context(request);
  if(lookup){const prior=recover(snapshot,normalized);if(prior){return prior}}
  const claim=jobs.claimGenerationJob(snapshot.requestId,normalized);
  if(!claim.created){return recover(snapshot,normalized)}
  const outcome=await resolve({snapshot,modelInput,draftId:snapshot.draftId??randomUUID()});
  if(!isDeepStrictEqual(modelInput,approvedFlexibleFixtureContext(snapshot,readAuthorizedContext))){
   throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH');
  }
  if(lookup){return recover(snapshot,normalized)}
  return publish(snapshot,normalized,outcome,claim.job.createdAt+GENERATION_LIMITS.ttlMinutes*60000);
 }
 // Resolve the original approved request on the trusted owner side. This
 // guard runs inside the save transaction, not in an earlier network call.
 function assertFirstSaveContext(save){
  const trusted=readAuthorizedContext(save.requestId);
  if(trusted?.request?.requestId!==save.requestId){throw fail('FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED')}
  const {snapshot,normalized}=context(trusted.request);
  const result=recover(snapshot,normalized);
  if(result==null){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  if(result.status==='saved'){return true}
  if(result.status!=='draft_ready'||result.outcome.draftId!==save.draftId||
   result.outcome.revision!==save.resultRevision){throw fail('UNIFIED_FIXTURE_SAVE_STALE')}
  return true;
 }
 const store=flexibleFixtureAccess(db,{ownerId,clock,assertFirstSaveContext,backgroundProof});
 return Object.freeze({start,saveFirst:store.saveFirst,recover:request=>{
  const {snapshot,normalized}=context(request);
  return recover(snapshot,normalized);
 }});
}
