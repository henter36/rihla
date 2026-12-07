// #19: server-side bearer session registry. Provisioning is trusted server
// code only; this is not a public login, identity provider or production MFA.
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,createHash} from 'node:crypto';
const fail=code=>Object.assign(Error(code),{code});
const validId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
const validToken=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
export const SESSION_MAX_MS=8*60*60*1000;
const validTime=x=>Number.isSafeInteger(x)&&x>=0;
export function openSessions(path,{clock=Date.now}={}){
 const db=new DatabaseSync(path);
 try{
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS session_accounts(id TEXT PRIMARY KEY NOT NULL,enabled INTEGER NOT NULL CHECK(enabled IN (0,1)));
   CREATE TABLE IF NOT EXISTS account_sessions(token_hash TEXT PRIMARY KEY NOT NULL,account_id TEXT NOT NULL REFERENCES session_accounts(id),issued_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS account_sessions_owner ON account_sessions(account_id);`);
 }catch(e){db.close();throw e}
 const now=()=>{const n=clock();if(!validTime(n))throw fail('SESSION_CLOCK_INVALID');return n};
 return Object.freeze({
  provision(id){
   if(!validId(id))throw fail('SESSION_ACCOUNT_INVALID');
   db.prepare('INSERT INTO session_accounts VALUES(?,1)').run(id);
  },
  issue(id,duration=SESSION_MAX_MS){
   if(!validId(id)||!Number.isSafeInteger(duration)||duration<=0||duration>SESSION_MAX_MS)throw fail('SESSION_INPUT_INVALID');
   const start=now(),end=start+duration;
   if(!validTime(end))throw fail('SESSION_CLOCK_INVALID');
   const token=randomBytes(32).toString('hex');
   db.exec('BEGIN IMMEDIATE');
   try{
    if(db.prepare('SELECT enabled FROM session_accounts WHERE id=?').get(id)?.enabled!==1)throw fail('SESSION_ACCOUNT_DISABLED');
    db.prepare('DELETE FROM account_sessions WHERE expires_at<=?').run(start);
    if(Number(db.prepare('SELECT COUNT(*) AS n FROM account_sessions WHERE account_id=?').get(id).n)>=10)throw fail('SESSION_CAPACITY');
    db.prepare('INSERT INTO account_sessions VALUES(?,?,?,?)').run(hash(token),id,start,end);
    db.exec('COMMIT');return {token,expiresAt:end};
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  // Trusted service lookup, not a credential or a session.
  isAccountLive(id){
   return validId(id)&&db.prepare('SELECT enabled FROM session_accounts WHERE id=?').get(id)?.enabled===1;
  },
  resolve(token){
   if(!validToken(token))return null;
   const n=now();
   const row=db.prepare('SELECT s.account_id,s.expires_at FROM account_sessions s JOIN session_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND a.enabled=1 AND s.issued_at<=? AND s.expires_at>?').get(hash(token),n,n);
   return row?{id:row.account_id,expiresAt:row.expires_at}:null;
  },
  revoke(token){
   if(!validToken(token))return false;
   return db.prepare('DELETE FROM account_sessions WHERE token_hash=?').run(hash(token)).changes===1;
  },
  disable(id){
   if(!validId(id))throw fail('SESSION_ACCOUNT_INVALID');
   db.exec('BEGIN IMMEDIATE');
   try{
    const result=db.prepare('UPDATE session_accounts SET enabled=0 WHERE id=?').run(id);
    db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(id);
    db.exec('COMMIT');return result.changes===1;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  close:()=>db.close()
 });
}
