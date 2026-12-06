// Independent, trusted dispatch journal. It must never be restored with the
// traveler database. No provider calls, raw owner IDs, mail, or reservation
// references. A claim is a one-way gate, NOT evidence a message was sent.
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {openSync,closeSync,statSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
const fail=code=>Object.assign(Error(code),{code});
const DAY=86400000,RETENTION=37*DAY,MAX_TIME=8640000000000000;
const text=(v,n)=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=n&&!/[<>\x00-\x1f\x7f]/.test(v);
const owner=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const time=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_TIME-RETENTION;
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const digest=(key,scope,parts)=>createHmac('sha256',key).update(JSON.stringify([scope,parts])).digest('hex');
function sameFile(path,excludePath){
 if(resolve(path)===resolve(excludePath)){return true}
 try{
  const a=statSync(realpathSync(path)),b=statSync(realpathSync(excludePath));
  return a.dev===b.dev&&a.ino===b.ino;
 }catch(e){if(e.code==='ENOENT'){return false}throw e}
}
function validTerms(t){
 if(!t||!text(t.recipientId,200)||!text(t.serviceId,200)||!['restaurant','activity'].includes(t.serviceType)||!day(t.date)||!text(t.zone,100)){return false}
 if(!Number.isSafeInteger(t.minute)||t.minute<0||t.minute>=1440){return false}
 try{new Intl.DateTimeFormat('en',{timeZone:t.zone});return true}catch{return false}
}
function serviceFingerprint(secret,ownerId,terms){
 if(!owner(ownerId)||!validTerms(terms)){throw fail('DISPATCH_IDENTITY_INVALID')}
 // Deliberately exclude local trip/request IDs, party, price and channel:
 // a restored database must not bypass the claim by creating another ID.
 return digest(secret,'rihla-dispatch-service-v1',[ownerId,terms.recipientId,terms.serviceType,terms.serviceId,terms.date,terms.zone,terms.minute]);
}
function attemptFingerprint(secret,ownerId,attemptId){
 if(!owner(ownerId)||!text(attemptId,128)){throw fail('DISPATCH_ATTEMPT_INVALID')}
 return digest(secret,'rihla-dispatch-attempt-v1',[ownerId,attemptId]);
}
function openDatabase(path,secret,create){
 if(create){closeSync(openSync(path,'wx',0o600))}
 else{statSync(path)}
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;');
  if(create){
   db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE dispatch_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL,key_check TEXT NOT NULL);
    CREATE TABLE dispatch_claims(service_key TEXT PRIMARY KEY NOT NULL,attempt_key TEXT UNIQUE NOT NULL,claimed_at INTEGER NOT NULL,retained_until INTEGER NOT NULL,outcome TEXT NOT NULL CHECK(outcome IN ('claimed','sent','not_sent','unknown')));
    CREATE INDEX dispatch_expiry ON dispatch_claims(retained_until);`);
   db.prepare('INSERT INTO dispatch_meta VALUES(1,1,?)').run(digest(secret,'rihla-dispatch-key-v1',[]));
   db.exec('COMMIT');
  }
  const meta=db.prepare('SELECT version,key_check FROM dispatch_meta WHERE singleton=1').get();
  if(meta?.version!==1||meta.key_check!==digest(secret,'rihla-dispatch-key-v1',[])){throw fail('DISPATCH_JOURNAL_KEY_MISMATCH')}
  db.exec(`CREATE TABLE IF NOT EXISTS dispatch_prior_attempts(service_key TEXT NOT NULL,attempt_key TEXT PRIMARY KEY NOT NULL,claimed_at INTEGER NOT NULL,retained_until INTEGER NOT NULL,outcome TEXT NOT NULL CHECK(outcome='not_sent')); CREATE INDEX IF NOT EXISTS dispatch_prior_expiry ON dispatch_prior_attempts(retained_until);`);
  db.exec('CREATE TABLE IF NOT EXISTS dispatch_acceptance(attempt_key TEXT PRIMARY KEY NOT NULL, service_key TEXT NOT NULL, accepted_at INTEGER NOT NULL, retained_until INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS dispatch_acceptance_expiry ON dispatch_acceptance(retained_until);');
  db.exec('CREATE TABLE IF NOT EXISTS dispatch_provider_receipt(attempt_key TEXT PRIMARY KEY NOT NULL, service_key TEXT NOT NULL, provider_key TEXT UNIQUE NOT NULL, retained_until INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS dispatch_provider_expiry ON dispatch_provider_receipt(retained_until);');
  return db;
 }catch(e){db.close();throw e}
}
export function openDispatchJournal(path,{key,create=false,excludePath}={}){
 if(!text(path,4096)||!text(excludePath,4096)||path===':memory:'||!Buffer.isBuffer(key)||key.length!==32){throw fail('DISPATCH_JOURNAL_CONFIG_INVALID')}
 if(sameFile(path,excludePath)){throw fail('DISPATCH_JOURNAL_MUST_BE_SEPARATE')}
 const secret=Buffer.from(key);
 let db;
 try{db=openDatabase(path,secret,create)}catch(e){secret.fill(0);throw e}
 const read=db.prepare('SELECT claimed_at,retained_until,outcome FROM dispatch_claims WHERE service_key=?');
 const insert=db.prepare("INSERT INTO dispatch_claims VALUES(?,?,?,?,'claimed') ON CONFLICT DO NOTHING");
 const finish=db.prepare("UPDATE dispatch_claims SET outcome=? WHERE service_key=? AND attempt_key=? AND outcome='claimed'");
 const checkAttempt=db.prepare('SELECT outcome FROM dispatch_claims WHERE service_key=? AND attempt_key=? UNION ALL SELECT outcome FROM dispatch_prior_attempts WHERE service_key=? AND attempt_key=?');
 const accepted=db.prepare('SELECT accepted_at FROM dispatch_acceptance WHERE service_key=? AND attempt_key=?');
 const receipt=db.prepare('INSERT INTO dispatch_acceptance SELECT attempt_key,service_key,?,retained_until FROM dispatch_claims WHERE service_key=? AND attempt_key=? AND outcome=\'sent\' AND claimed_at<=? AND retained_until>?');
 const providerReceipt=db.prepare('INSERT INTO dispatch_provider_receipt SELECT attempt_key,service_key,?,retained_until FROM dispatch_claims WHERE service_key=? AND attempt_key=? AND outcome=\'sent\'');
 const providerMatch=db.prepare('SELECT provider_key FROM dispatch_provider_receipt WHERE service_key=? AND attempt_key=?');
 const used=db.prepare('SELECT 1 FROM dispatch_claims WHERE attempt_key=? UNION ALL SELECT 1 FROM dispatch_prior_attempts WHERE attempt_key=?');
 const archive=db.prepare("INSERT INTO dispatch_prior_attempts SELECT service_key,attempt_key,claimed_at,retained_until,outcome FROM dispatch_claims WHERE service_key=? AND attempt_key=? AND outcome='not_sent'");
 const replace=db.prepare("UPDATE dispatch_claims SET attempt_key=?,claimed_at=?,retained_until=?,outcome='claimed' WHERE service_key=? AND attempt_key=? AND outcome='not_sent'");
 function atomic(fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
 }
 function priorOutcome(service,attempt){return checkAttempt.get(service,attempt,service,attempt)?.outcome??null}
 function claimTimes(terms,now){
  const serviceDate=Date.parse(terms.date);
  if(!time(now)||!time(serviceDate)||serviceDate+2*DAY<now){throw fail('DISPATCH_CLAIM_TIME_INVALID')}
  return Math.max(now,serviceDate)+RETENTION;
 }
 return Object.freeze({
  claim({ownerId,terms,attemptId,now}){
   const service=serviceFingerprint(secret,ownerId,terms),attempt=attemptFingerprint(secret,ownerId,attemptId);
   const retainedUntil=claimTimes(terms,now);
   return atomic(()=>!used.get(attempt,attempt)&&insert.run(service,attempt,now,retainedUntil).changes===1);
  },
  // Only the server may call this after a fresh explicit authorization.
  // The exact previous attempt must be the current, definitely non-sent
  // attempt. A historical snapshot cannot consume the same release twice.
  claimRetry({ownerId,terms,attemptId,previousAttemptId,now}){
   const service=serviceFingerprint(secret,ownerId,terms),attempt=attemptFingerprint(secret,ownerId,attemptId),previous=attemptFingerprint(secret,ownerId,previousAttemptId);
   const retainedUntil=claimTimes(terms,now);
   return atomic(()=>{
    if(used.get(attempt,attempt)||priorOutcome(service,previous)!=='not_sent'){return false}
    if(archive.run(service,previous).changes!==1){return false}
    if(replace.run(attempt,now,retainedUntil,service,previous).changes!==1){throw fail('DISPATCH_RETRY_CONFLICT')}
    return true;
   });
  },
  outcome({ownerId,terms}){
   const row=read.get(serviceFingerprint(secret,ownerId,terms));
   return row?{outcome:row.outcome,claimedAt:row.claimed_at}:null;
  },
  attemptOutcome({ownerId,terms,attemptId}){
   return priorOutcome(serviceFingerprint(secret,ownerId,terms),attemptFingerprint(secret,ownerId,attemptId));
  },
  acceptanceTime({ownerId,terms,attemptId}){
   const service=serviceFingerprint(secret,ownerId,terms),attempt=attemptFingerprint(secret,ownerId,attemptId);
   return priorOutcome(service,attempt)==='sent'?(accepted.get(service,attempt)?.accepted_at??null):null;
  },
  matchesProviderReceipt({ownerId,terms,attemptId,providerMessageId}){
   if(!text(providerMessageId,256)){return false}
   const service=serviceFingerprint(secret,ownerId,terms),attempt=attemptFingerprint(secret,ownerId,attemptId);
   const provider=digest(secret,'rihla-ses-receipt-v1',[providerMessageId]);
   return priorOutcome(service,attempt)==='sent'&&providerMatch.get(service,attempt)?.provider_key===provider;
  },
  finish({ownerId,terms,attemptId,outcome,acceptedAt=null,providerMessageId=null}){
   if(!['sent','not_sent','unknown'].includes(outcome)){throw fail('DISPATCH_OUTCOME_INVALID')}
   const service=serviceFingerprint(secret,ownerId,terms),attempt=attemptFingerprint(secret,ownerId,attemptId);
   if(acceptedAt!==null&&(outcome!=='sent'||!time(acceptedAt))){throw fail('DISPATCH_ACCEPTANCE_INVALID')}
   if(providerMessageId!==null&&(outcome!=='sent'||!text(providerMessageId,256))){throw fail('DISPATCH_PROVIDER_RECEIPT_INVALID')}
   const provider=providerMessageId===null?null:digest(secret,'rihla-ses-receipt-v1',[providerMessageId]);
   return atomic(()=>{
    if(finish.run(outcome,service,attempt).changes===1){
     if(acceptedAt!==null&&receipt.run(acceptedAt,service,attempt,acceptedAt,acceptedAt).changes!==1){throw fail('DISPATCH_ACCEPTANCE_INVALID')}
     if(provider!==null&&providerReceipt.run(provider,service,attempt).changes!==1){throw fail('DISPATCH_PROVIDER_RECEIPT_INVALID')}
     return;
    }
    if(priorOutcome(service,attempt)!==outcome){throw fail('DISPATCH_OUTCOME_CONFLICT')}
    if(acceptedAt!==null&&accepted.get(service,attempt)?.accepted_at!==acceptedAt){throw fail('DISPATCH_ACCEPTANCE_CONFLICT')}
    if(provider!==null&&providerMatch.get(service,attempt)?.provider_key!==provider){throw fail('DISPATCH_PROVIDER_RECEIPT_CONFLICT')}
   });
  },
  prune(now){
   if(!time(now)){throw fail('DISPATCH_CLAIM_TIME_INVALID')}
   return atomic(()=>{
    db.prepare('DELETE FROM dispatch_acceptance WHERE retained_until<=?').run(now);
    db.prepare('DELETE FROM dispatch_provider_receipt WHERE retained_until<=?').run(now);
    return db.prepare('DELETE FROM dispatch_claims WHERE retained_until<=?').run(now).changes+db.prepare('DELETE FROM dispatch_prior_attempts WHERE retained_until<=?').run(now).changes;
   });
  },
  close(){db.close();secret.fill(0)}
 });
}
