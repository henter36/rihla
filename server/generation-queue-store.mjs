// Internal durable acceptance; a queue entry proves no execution has been
// dispatched yet. Taking it is a one-way handoff, not a retry or lease.
import {createHash} from 'node:crypto';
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
 return db.prepare('DELETE FROM owned_generation_queue WHERE expires_at<=?').run(at).changes;
}
export function discardGenerationQueue(db){
 db.exec('DELETE FROM owned_generation_queue');
}
export function generationQueueAccess(db,ownerId,{clock=Date.now}={}){
 const find=db.prepare('SELECT status,input_fingerprint,created_at FROM owned_attempts WHERE owner_id=? AND id=?');
 const insert=db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint) VALUES(?,?,?,'started',?)");
 const put=db.prepare('INSERT INTO owned_generation_queue(owner_id,id,expires_at,body) VALUES(?,?,?,?)');
 const pending=db.prepare("SELECT q.body,q.expires_at,a.input_fingerprint FROM owned_generation_queue q JOIN owned_attempts a ON a.owner_id=q.owner_id AND a.id=q.id WHERE q.owner_id=? AND q.id=? AND a.status='started' AND q.expires_at>?");
 const next=db.prepare("SELECT q.id FROM owned_generation_queue q JOIN owned_attempts a ON a.owner_id=q.owner_id AND a.id=q.id WHERE q.owner_id=? AND a.status='started' AND q.expires_at>? ORDER BY a.created_at,q.id LIMIT 1");
 const remove=db.prepare('DELETE FROM owned_generation_queue WHERE owner_id=? AND id=?');
 const purgeOwner=db.prepare('DELETE FROM owned_generation_queue WHERE owner_id=? AND expires_at<=?');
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
 function take(id){
  return transaction(()=>{
   const at=time();purgeOwner.run(ownerId,at);
   const row=readPending(id,at);
   if(!row)return null;
   if(remove.run(ownerId,id).changes!==1)throw fail('GENERATION_LEDGER_CONFLICT');
   return JSON.parse(row.body);
  });
 }
 return Object.freeze({acceptGenerationQueue:accept,isGenerationQueued:id=>!!readPending(id,time()),takeGenerationQueue:take,nextGenerationQueuedId:()=>next.get(ownerId,time())?.id??null});
}
