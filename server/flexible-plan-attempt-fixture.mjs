// Isolated attempt ledger adapter for the flexible fixture. Uses the same
// owned_attempts / owned_generation_drafts as the approved save proof (#608).
// Only synthetic context and in-memory SQLite are supported; no public route.
import {isDeepStrictEqual} from 'node:util';
import {randomUUID} from 'node:crypto';
import {generationJobAccess,generationInputFingerprint} from './generation-job-store.mjs';
import {GENERATION_LIMITS} from './itinerary-planner.mjs';
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {approvedFlexibleFixtureContext,runFlexiblePlanJourneyFixture} from './flexible-plan-journey-fixture.mjs';
import {inspectUnifiedRequest} from './unified-trip-diagnostics.mjs';
import {flexibleFixtureAccess} from './unified-flexible-fixture-store.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
function assertMemory(db){
 const databases=db.prepare('PRAGMA database_list').all();
 if(databases.length!==1||databases[0].name!=='main'||databases[0].file!==''){
  throw fail('UNIFIED_FIXTURE_MEMORY_REQUIRED');
 }
}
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
 assertMemory(db);
 if(typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)||
  typeof readAuthorizedContext!=='function'||typeof readObservations!=='function'||
  typeof fetcher!=='function'||fetcher===globalThis.fetch){throw fail('FLEXIBLE_FIXTURE_ACCESS_REQUIRED')}
 const jobs=generationJobAccess(db,ownerId,{clock,referenceFixtures:true});
 const get=db.prepare('SELECT status,input_fingerprint,result_trip_id,result_revision,result_expires_at FROM owned_attempts WHERE owner_id=? AND id=?');
 const getBody=db.prepare('SELECT body,expires_at FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const finish=db.prepare("UPDATE owned_attempts SET status=?,result_trip_id=?,result_revision=?,result_expires_at=? WHERE owner_id=? AND id=? AND status='started' AND input_fingerprint=? AND execution_token IS NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const put=db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 function recover(request,normalized){
  const row=get.get(ownerId,request.requestId);
  if(!row){return null}
  if(row.input_fingerprint!==generationInputFingerprint(normalized)){throw fail('GENERATION_REQUEST_ID_REUSED')}
  if(row.status==='saved'){return {status:'saved',tripId:row.result_trip_id}}
  if(!['draft_ready','blocked'].includes(row.status)){return {status:'unknown_outcome',requestId:request.requestId}}
  const stored=getBody.get(ownerId,request.requestId);
  if(!stored||stored.expires_at!==row.result_expires_at||stored.expires_at<=clock()){
   return {status:'unavailable',requestId:request.requestId};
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
 function publish(request,normalized,outcome,expiresAt){
  assertMemory(db);
  const status=outcome.kind==='flexible'?'draft_ready':'blocked';
  const tripId=status==='draft_ready'?randomUUID():null;
  const privateRequest={...request,authorizationRef:null};
  db.exec('BEGIN IMMEDIATE');
  try{
   if(expiresAt<=clock()||finish.run(status,tripId,outcome.revision,expiresAt,ownerId,request.requestId,
    generationInputFingerprint(normalized)).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   put.run(ownerId,request.requestId,expiresAt,JSON.stringify({kind:'unified_flexible_fixture',version:1,request:privateRequest,outcome}));
   db.exec('COMMIT');
  }catch(error){db.exec('ROLLBACK');throw error}
  return recover(request,normalized);
 }
 function context(request){
  assertMemory(db);checkRequest(request);
  const snapshot=structuredClone(request),modelInput=approvedFlexibleFixtureContext(snapshot,readAuthorizedContext);
  return {snapshot,modelInput,normalized:claimInput(snapshot,modelInput,taskVersion)};
 }
 async function start(request){
  const {snapshot,modelInput,normalized}=context(request);
  const claim=jobs.claimGenerationJob(snapshot.requestId,normalized);
  if(!claim.created){return recover(snapshot,normalized)}
  const outcome=await runFlexiblePlanJourneyFixture({request:snapshot,draftId:snapshot.draftId??randomUUID(),
   revision:1,readAuthorizedContext,fetcher,readObservations,expectedModelInput:modelInput,taskVersion});
  if(!isDeepStrictEqual(modelInput,approvedFlexibleFixtureContext(snapshot,readAuthorizedContext))){
   throw fail('FLEXIBLE_FIXTURE_CONTEXT_MISMATCH');
  }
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
 const store=flexibleFixtureAccess(db,{ownerId,clock,assertFirstSaveContext});
 return Object.freeze({start,saveFirst:store.saveFirst,recover:request=>{
  const {snapshot,normalized}=context(request);
  return recover(snapshot,normalized);
 }});
}
