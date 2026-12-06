// Trusted fixture erasure intent journal. Kept outside the replaceable
// traveler database. No raw owner IDs, secrets, trip data, or sessions.
import {DatabaseSync} from 'node:sqlite';
import {createHmac} from 'node:crypto';
import {openSync,closeSync,statSync,realpathSync} from 'node:fs';
import {resolve} from 'node:path';
const fail=code=>Object.assign(Error(code),{code});
const validTime=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const digest=(key,value)=>createHmac('sha256',key).update(value).digest('hex');
export const accountFingerprint=(key,ownerId)=>digest(key,'rihla-erasure-v1\0'+ownerId);
function sameFile(path,excludePath){
 if(resolve(path)===resolve(excludePath)){return true}
 try{
  const a=statSync(realpathSync(path)),b=statSync(realpathSync(excludePath));
  return a.dev===b.dev&&a.ino===b.ino;
 }catch(e){if(e.code==='ENOENT'){return false}throw e}
}
function retainedUntil(at){
 const d=new Date(at);d.setUTCFullYear(d.getUTCFullYear()+3);
 if(!validTime(d.getTime())){throw fail('ERASURE_JOURNAL_TIME_INVALID')}
 return d.getTime();
}
function verify(db,key){
 const meta=db.prepare('SELECT version,key_check FROM erasure_journal_meta WHERE singleton=1').get();
 if(meta?.version!==1||meta.key_check!==digest(key,'rihla-erasure-journal-key-v1')){throw fail('ERASURE_JOURNAL_KEY_MISMATCH')}
}
export function openErasureJournal(path,{key,create=false,excludePath}={}){
 if(typeof path!=='string'||!path||typeof excludePath!=='string'||!excludePath||path===':memory:'||!Buffer.isBuffer(key)||key.length!==32){throw fail('ERASURE_JOURNAL_CONFIG_INVALID')}
 if(sameFile(path,excludePath)){throw fail('ERASURE_JOURNAL_MUST_BE_SEPARATE')}
 const secret=Buffer.from(key);
 if(create){closeSync(openSync(path,'wx',0o600))}
 else{statSync(path)}
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;');
  if(create){
   db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE erasure_journal_meta(singleton INTEGER PRIMARY KEY CHECK(singleton=1),version INTEGER NOT NULL,key_check TEXT NOT NULL);
    CREATE TABLE erasure_claims(id TEXT PRIMARY KEY NOT NULL,account_fingerprint TEXT NOT NULL,created_at INTEGER NOT NULL,claimed_at INTEGER NOT NULL,completed_at INTEGER,retained_until INTEGER);
    CREATE INDEX erasure_claim_expiry ON erasure_claims(retained_until);`);
   db.prepare('INSERT INTO erasure_journal_meta VALUES(1,1,?)').run(digest(secret,'rihla-erasure-journal-key-v1'));
   db.exec('COMMIT');
  }
  verify(db,secret);
 }catch(e){db.close();secret.fill(0);throw e}
 const read=db.prepare('SELECT * FROM erasure_claims WHERE id=?');
 return Object.freeze({
  claim({id,ownerId,createdAt,claimedAt}){
   if(!validId(id)||!validId(ownerId)||!validTime(createdAt)||!validTime(claimedAt)||claimedAt<createdAt){throw fail('ERASURE_JOURNAL_CLAIM_INVALID')}
   const fingerprint=accountFingerprint(secret,ownerId);
   db.prepare('INSERT INTO erasure_claims VALUES(?,?,?,?,NULL,NULL) ON CONFLICT(id) DO NOTHING').run(id,fingerprint,createdAt,claimedAt);
   const row=read.get(id);
   if(row.account_fingerprint!==fingerprint||row.created_at!==createdAt||row.claimed_at>claimedAt||row.completed_at!==null){throw fail('ERASURE_JOURNAL_CLAIM_CONFLICT')}
   return row.claimed_at;
  },
  complete(id,at){
   const row=read.get(id);
   if(!row||!validTime(at)||at<row.claimed_at){throw fail('ERASURE_JOURNAL_COMPLETION_INVALID')}
   if(row.completed_at!==null){
    if(row.completed_at!==at){throw fail('ERASURE_JOURNAL_COMPLETION_CONFLICT')}
    return;
   }
   db.prepare('UPDATE erasure_claims SET completed_at=?,retained_until=? WHERE id=? AND completed_at IS NULL').run(at,retainedUntil(at),id);
  },
  list(){return db.prepare('SELECT id,account_fingerprint,created_at,claimed_at,completed_at,retained_until FROM erasure_claims ORDER BY claimed_at,id').all()},
  prune(at){
   if(!validTime(at)){throw fail('ERASURE_JOURNAL_TIME_INVALID')}
   return db.prepare('DELETE FROM erasure_claims WHERE completed_at IS NOT NULL AND retained_until<=?').run(at).changes;
  },
  close(){db.close();secret.fill(0)}
 });
}
