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
function openPrivateGeneralDatabase(directory,{reopen=false},filename,id,init){
 const path=join(privateDirectory(directory),filename);
 for(const sidecar of [path+'-journal',path+'-wal',path+'-shm'])checkFile(sidecar,true);
 if(!reopen)closeSync(openSync(path,'wx',0o600));
 checkFile(path);
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=5000');
  if(reopen){
   if(db.prepare('PRAGMA application_id').get().application_id!==id)throw invalid();
  }else{
   db.exec('BEGIN IMMEDIATE');
   try{init(db);db.exec('COMMIT')}catch(error){db.exec('ROLLBACK');throw error}
  }
  openOwnedStore(path,{ownerId:'general-rehearsal-bootstrap'}).close();
  return db;
 }catch(error){db.close();throw error}
}
export function openGeneralRehearsalDatabase(directory,{testOnly=false,reopen=false}={}){
 if(testOnly!==true)throw fail('REHEARSAL_LEDGER_TEST_ONLY');
 return openPrivateGeneralDatabase(directory,{reopen},file,applicationId,initialize);
}
// Operator and offline rehearsal cannot open one another's databases. Even
// the simulated operator uses a different database identity from live.
function initializeOperator(db,id){
 db.exec(`CREATE TABLE general_operator_grants(
  grant_id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, fingerprint TEXT NOT NULL);
  CREATE TABLE general_operator_requests(
  owner_id TEXT NOT NULL, request_id TEXT PRIMARY KEY NOT NULL, run_id TEXT UNIQUE NOT NULL,
  created_at INTEGER NOT NULL, snapshot TEXT, snapshot_hash TEXT, duplicate_request_id TEXT,
  grant_id TEXT, request_fingerprint TEXT, reserved_micros INTEGER,
  receipt TEXT, receipt_hash TEXT, receipt_id TEXT UNIQUE, claim_id TEXT UNIQUE, claimed_at INTEGER,
  result TEXT, result_hash TEXT, completed_at INTEGER, diagnostic TEXT, diagnostic_hash TEXT,
  UNIQUE(owner_id,request_fingerprint),
  CHECK(request_id<>run_id), CHECK((snapshot IS NULL)=(snapshot_hash IS NULL)),
  CHECK((receipt IS NULL)=(receipt_hash IS NULL) AND (receipt IS NULL)=(receipt_id IS NULL)),
  CHECK((receipt IS NULL)=(grant_id IS NULL) AND (receipt IS NULL)=(reserved_micros IS NULL)),
  CHECK((receipt IS NULL)=(request_fingerprint IS NULL)),
  CHECK((claim_id IS NULL)=(claimed_at IS NULL)),
  CHECK((result IS NULL)=(result_hash IS NULL) AND (result IS NULL)=(completed_at IS NULL)),
  CHECK((diagnostic IS NULL)=(diagnostic_hash IS NULL)),
  CHECK(receipt IS NULL OR snapshot IS NOT NULL), CHECK(claim_id IS NULL OR receipt IS NOT NULL),
  CHECK(result IS NULL OR claim_id IS NOT NULL), CHECK(diagnostic IS NULL OR claim_id IS NOT NULL),
  CHECK(duplicate_request_id IS NULL OR (duplicate_request_id<>request_id AND receipt IS NULL)));
  PRAGMA application_id=${id};`);
}
export function openGeneralOperatorDatabase(directory,{testOnly=false,liveEnabled=false,reopen=false}={}){
 if(typeof testOnly!=='boolean'||typeof liveEnabled!=='boolean'||testOnly===liveEnabled)throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 const id=testOnly?0x52494754:0x5249474c;
 const filename=testOnly?'general-operator-test.sqlite':'general-operator.sqlite';
 return openPrivateGeneralDatabase(directory,{reopen},filename,id,db=>initializeOperator(db,id));
}
