// Separate, explicitly opted-in local rehearsal database. Never opens the
// production ledger or a caller-provided SQLite connection.
import {openOwnedStore} from './owned-store.mjs';
import {DatabaseSync} from 'node:sqlite';
import {closeSync,lstatSync,openSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {fail} from './reference-general-rehearsal-record.mjs';

const file='general-rehearsal.sqlite',applicationId=0x52494752;
const invalid=()=>fail('REHEARSAL_LEDGER_PRIVATE_FILE_REQUIRED');
function ownedPrivate(info){
 return (info.mode&0o077)===0&&(typeof process.getuid!=='function'||info.uid===process.getuid());
}
function privateDirectory(directory){
 if(typeof directory!=='string'||!isAbsolute(directory)||realpathSync(directory)!==directory)throw invalid();
 const info=lstatSync(directory);
 if(!info.isDirectory()||!ownedPrivate(info))throw invalid();
 return directory;
}
function checkFile(path,optional=false){
 let info;
 try{info=lstatSync(path)}catch(error){
  if(optional&&error.code==='ENOENT')return;
  throw error;
 }
 if(!info.isFile()||info.nlink!==1||!ownedPrivate(info))throw invalid();
}
function initialize(db){
 db.exec(`CREATE TABLE general_rehearsals(
  owner_id TEXT NOT NULL, request_id TEXT PRIMARY KEY NOT NULL, run_id TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL, snapshot TEXT, snapshot_hash TEXT,
  receipt TEXT, receipt_hash TEXT, receipt_id TEXT UNIQUE, claim_id TEXT UNIQUE, claimed_at INTEGER,
  result TEXT, result_hash TEXT, completed_at INTEGER,
  CHECK(request_id<>run_id),
  CHECK((snapshot IS NULL)=(snapshot_hash IS NULL)),
  CHECK((receipt IS NULL)=(receipt_hash IS NULL) AND (receipt IS NULL)=(receipt_id IS NULL)),
  CHECK((claim_id IS NULL)=(claimed_at IS NULL)),
  CHECK((result IS NULL)=(result_hash IS NULL) AND (result IS NULL)=(completed_at IS NULL)),
  CHECK(receipt IS NULL OR snapshot IS NOT NULL), CHECK(claim_id IS NULL OR receipt IS NOT NULL),
  CHECK(result IS NULL OR claim_id IS NOT NULL));
  PRAGMA application_id=${applicationId};`);
}
export function openGeneralRehearsalDatabase(directory,{testOnly=false,reopen=false}={}){
 if(testOnly!==true)throw fail('REHEARSAL_LEDGER_TEST_ONLY');
 const path=join(privateDirectory(directory),file);
 for(const sidecar of [path+'-journal',path+'-wal',path+'-shm'])checkFile(sidecar,true);
 if(!reopen)closeSync(openSync(path,'wx',0o600));
 checkFile(path);
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000');
  if(reopen){
   if(db.prepare('PRAGMA application_id').get().application_id!==applicationId)throw invalid();
  }else{
   db.exec('BEGIN IMMEDIATE');
   try{initialize(db);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}
  }
  // Same native owned_trips schema and reader as the traveler store. This
  // path has already passed the private rehearsal application-id check.
  openOwnedStore(path,{ownerId:'general-rehearsal-bootstrap'}).close();
  return db;
 }catch(error){db.close();throw error}
}
