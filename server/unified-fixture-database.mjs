// Shared ledger schema, with a separate opt-in restart proof for the fixed
// public synthetic case. No production DB, live dispatch or HTTP registration.
import {DatabaseSync} from 'node:sqlite';
import {closeSync,lstatSync,openSync,realpathSync,statSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {initializeGenerationJobMetadata} from './generation-job-store.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const proofOwner='synthetic_owner';
const proofFile='background-attempt-proof.sqlite';
const applicationId=0x52495042; // dedicated RIHLA public background proof
const proofDatabases=new WeakMap();
function initialize(db){
 db.exec(`PRAGMA foreign_keys=ON;
   CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,
    body TEXT NOT NULL,UNIQUE(owner_id,id));
   CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
 initializeGenerationJobMetadata(db);
}
export function createUnifiedFixtureDatabase(){
 const db=new DatabaseSync(':memory:');
 try{initialize(db);return db}
 catch(error){db.close();throw error}
}
function privateDirectory(directory){
 if(typeof directory!=='string'||!isAbsolute(directory)){throw fail('BACKGROUND_PROOF_DIRECTORY_REQUIRED')}
 const dir=realpathSync(directory),info=statSync(dir),base=realpathSync(tmpdir());
 if(dirname(dir)!==base||!info.isDirectory()||(info.mode&0o077)!==0){throw fail('BACKGROUND_PROOF_DIRECTORY_REQUIRED')}
 return dir;
}
// The test owns a private temporary directory and explicitly chooses creation
// or reopening. Never initialize an existing/foreign file or accept a raw DB.
export function openBackgroundProofDatabase(directory,{testOnly=false,reopen=false}={}){
 if(testOnly!==true){throw fail('BACKGROUND_PROOF_FIXTURE_REQUIRED')}
 const path=join(privateDirectory(directory),proofFile);
 if(reopen===true){
  const info=lstatSync(path);
  if(!info.isFile()||info.nlink!==1||(info.mode&0o077)!==0){throw fail('BACKGROUND_PROOF_DATABASE_INVALID')}
 }else{
  closeSync(openSync(path,'wx',0o600));
 }
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
  if(reopen===true){
   if(db.prepare('PRAGMA application_id').get().application_id!==applicationId){
    throw fail('BACKGROUND_PROOF_DATABASE_INVALID');
   }
  }else{
   db.exec('BEGIN IMMEDIATE');
   try{initialize(db);db.exec('PRAGMA application_id='+applicationId+'; COMMIT')}
   catch(error){db.exec('ROLLBACK');throw error}
  }
  proofDatabases.set(db,path);
  return db;
 }catch(error){db.close();throw error}
}
export function assertUnifiedFixtureDatabase(db,{backgroundProof=false,ownerId}={}){
 const databases=db.prepare('PRAGMA database_list').all();
 if(databases.length===1&&databases[0].name==='main'){
  if(databases[0].file===''){return}
  if(backgroundProof===true&&ownerId===proofOwner&&proofDatabases.get(db)===databases[0].file){return}
 }
 throw fail('UNIFIED_FIXTURE_MEMORY_REQUIRED');
}
