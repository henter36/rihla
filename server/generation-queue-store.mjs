// Internal durable acceptance; a queue entry proves no execution has been
// dispatched yet. Taking it atomically retains the normalized input in the
// existing attempt, but never requeues it or authorizes another execution.
import {createHash,randomUUID} from 'node:crypto';
import {assertRecoverableJourneyProgress} from './generation-journey-progress.mjs';
import {GENERATION_LIMITS,normalizeGeneration} from './itinerary-planner.mjs';
import {localInstant} from './research-transport.mjs';
const fail=code=>Object.assign(Error(code),{code});
const fingerprint=body=>createHash('sha256').update(body).digest('hex');
const validTime=at=>Number.isSafeInteger(at)&&at>=0&&at<=8640000000000000;
export function initializeGenerationQueue(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_generation_queue(
  owner_id TEXT NOT NULL,id TEXT NOT NULL,expires_at INTEGER NOT NULL,body TEXT NOT NULL,
  PRIMARY KEY(owner_id,id),FOREIGN KEY(owner_id,id) REFERENCES owned_attempts(owner_id,id) ON DELETE CASCADE);
  CREATE INDEX IF NOT EXISTS owned_generation_queue_expiry ON owned_generation_queue(expires_at);`);
}
export function purgeGenerationQueue(db,at){
 if(!validTime(at))throw fail('GENERATION_CLOCK_INVALID');
 db.prepare('UPDATE owned_attempts SET resume_input=NULL,resume_expires_at=NULL WHERE resume_expires_at<=?').run(at);
 return db.prepare('DELETE FROM owned_generation_queue WHERE expires_at<=?').run(at).changes;
}
export function discardGenerationQueue(db){
 db.exec('DELETE FROM owned_generation_queue');
 db.exec('UPDATE owned_attempts SET resume_input=NULL,resume_expires_at=NULL,execution_token=NULL WHERE resume_input IS NOT NULL OR resume_expires_at IS NOT NULL OR execution_token IS NOT NULL');
}
export function generationQueueAccess(db,ownerId,{clock=Date.now}={}){
 const find=db.prepare('SELECT status,input_fingerprint,created_at FROM owned_attempts WHERE owner_id=? AND id=?');
 const insert=db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint) VALUES(?,?,?,'started',?)");
 const put=db.prepare('INSERT INTO owned_generation_queue(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 const pending=db.prepare("SELECT q.body,q.expires_at,a.input_fingerprint FROM owned_generation_queue q JOIN owned_attempts a ON a.owner_id=q.owner_id AND a.id=q.id WHERE q.owner_id=? AND q.id=? AND a.status='started' AND q.expires_at>?");
 const next=db.prepare("SELECT q.id FROM owned_generation_queue q JOIN owned_attempts a ON a.owner_id=q.owner_id AND a.id=q.id WHERE q.owner_id=? AND a.status='started' AND q.expires_at>? ORDER BY a.created_at,q.id LIMIT 1");
 const remove=db.prepare('DELETE FROM owned_generation_queue WHERE owner_id=? AND id=?');
 const purgeOwner=db.prepare('DELETE FROM owned_generation_queue WHERE owner_id=? AND expires_at<=?');
 const retain=db.prepare("UPDATE owned_attempts SET resume_input=?,resume_expires_at=?,execution_token=? WHERE owner_id=? AND id=? AND status='started' AND resume_input IS NULL AND resume_expires_at IS NULL");
 const retained=db.prepare("SELECT resume_input AS body,input_fingerprint FROM owned_attempts WHERE owner_id=? AND id=? AND status='started' AND resume_expires_at>? AND resume_input IS NOT NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const recovery=db.prepare("SELECT resume_input AS body,input_fingerprint,execution_token,journey_progress FROM owned_attempts WHERE owner_id=? AND id=? AND status='started' AND resume_expires_at>? AND resume_input IS NOT NULL AND execution_token IS NOT NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)");
 const interrupted=db.prepare("SELECT id FROM owned_attempts WHERE owner_id=? AND status='started' AND resume_expires_at>? AND resume_input IS NOT NULL AND execution_token IS NOT NULL AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id) ORDER BY created_at,id");
 const transfer=db.prepare("UPDATE owned_attempts SET execution_token=? WHERE owner_id=? AND id=? AND status='started' AND execution_token=? AND journey_progress IS ?");
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_attempts WHERE owner_id=?');
 function time(){const at=clock();if(!validTime(at)){throw fail('GENERATION_CLOCK_INVALID')}return at}
 function transaction(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
 }
 function readPending(id,at){
  const row=pending.get(ownerId,id,at);
  if(row&&fingerprint(row.body)!==row.input_fingerprint){throw fail('GENERATION_LEDGER_CONFLICT')}
  return row;
 }
 function matchPrior(prior,raw,at){
  if(prior.input_fingerprint===null)throw fail('GENERATION_ATTEMPT_ALREADY_RECORDED');
  // Revalidate against the original acceptance time, not the reconnect time.
  // The original fingerprint must match and expiry is never renewed.
  const input=normalizeGeneration(raw,{now:prior.created_at});
  if(prior.input_fingerprint!==fingerprint(JSON.stringify(input)))throw fail('GENERATION_REQUEST_ID_REUSED');
  return {created:false,queued:!!readPending(input.requestId,at)};
 }
 function accept(raw){
  const at=time();
  return transaction(()=>{
   purgeOwner.run(ownerId,at);
   const prior=typeof raw?.requestId==='string'?find.get(ownerId,raw.requestId):null;
   if(prior)return matchPrior(prior,raw,at);
   const input=normalizeGeneration(raw,{now:at}),id=input.requestId,body=JSON.stringify(input),hash=fingerprint(body);
   const first=input.days[0],expiresAt=Math.min(at+GENERATION_LIMITS.ttlMinutes*60000,Date.parse(localInstant(first.date,first.start,first.zone)));
   if(!validTime(expiresAt)||expiresAt<=at)throw fail('GENERATION_WINDOW_INVALID');
   if(Number(count.get(ownerId).n)>=10000)throw fail('GENERATION_LEDGER_CAPACITY');
   insert.run(ownerId,id,at,hash);
   put.run(ownerId,id,expiresAt,body);
   return {created:true,queued:true};
  });
 }
 function take(id,fenced=false){
  return transaction(()=>{
   const at=time();purgeOwner.run(ownerId,at);
   const row=readPending(id,at);
   if(!row)return null;
   const token=fenced?randomUUID():null;
   if(retain.run(row.body,row.expires_at,token,ownerId,id).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   if(remove.run(ownerId,id).changes!==1)throw fail('GENERATION_LEDGER_CONFLICT');
   const input=JSON.parse(row.body);
   return fenced?{input,executionToken:token}:input;
  });
 }
 function readRetained(id){
  const row=retained.get(ownerId,id,time());
  if(!row)return null;
  if(fingerprint(row.body)!==row.input_fingerprint){throw fail('GENERATION_LEDGER_CONFLICT')}
  return JSON.parse(row.body);
 }
 // These capabilities are internal; the existing dispatch path does not use
 // them yet. Legacy unfenced attempts must never be adopted for recovery.
 function recoveryRow(id){
  const row=recovery.get(ownerId,id,time());
  if(row&&fingerprint(row.body)!==row.input_fingerprint){throw fail('GENERATION_LEDGER_CONFLICT')}
  return row;
 }
 function readRecovery(id){
  const row=recoveryRow(id);
  return row?{executionToken:row.execution_token,progress:row.journey_progress}:null;
 }
 function claimRecovery(id,expected){
  return transaction(()=>{
   const row=recoveryRow(id);
   if(!row||!expected||row.execution_token!==expected.executionToken||row.journey_progress!==expected.progress)return null;
   const progress=row.journey_progress===null?null:JSON.parse(row.journey_progress);
   assertRecoverableJourneyProgress(progress);
   const token=randomUUID();
   if(transfer.run(token,ownerId,id,row.execution_token,row.journey_progress).changes!==1){throw fail('GENERATION_LEDGER_CONFLICT')}
   return {input:JSON.parse(row.body),progress,executionToken:token};
  });
 }
 return Object.freeze({listGenerationRecoveryCandidates:()=>interrupted.all(ownerId,time()).map(row=>row.id),takeGenerationExecution:id=>take(id,true),readGenerationRecovery:readRecovery,claimGenerationRecovery:claimRecovery,readRetainedGenerationInput:readRetained,acceptGenerationQueue:accept,isGenerationQueued:id=>!!readPending(id,time()),takeGenerationQueue:id=>take(id),nextGenerationQueuedId:()=>next.get(ownerId,time())?.id??null});
}
