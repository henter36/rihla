// Explicit trusted maintenance for the synthetic, single-file session fixture.
// Never call from a public request. Production deployment is not implemented.
import {DatabaseSync} from 'node:sqlite';
import {openErasureJournal,accountFingerprint} from './privacy-erasure-journal.mjs';
import {PRIVACY_GRACE_MS} from './privacy-requests.mjs';
import {purgeExpiredBookingMessages} from './booking-message-store.mjs';
import {initializeGenerationJobMetadata,purgeExpiredGenerationDrafts} from './generation-job-store.mjs';
import {purgeExpiredPrivacyExports} from './privacy-exports.mjs';
import {initializeBookingPlaceEvidence} from './booking-place-evidence-store.mjs';
import {initializeBookingStateCorrelation} from './booking-state-correlation.mjs';
import {initializeFlightCorrelation} from './booking-flight-correlation.mjs';
import {initializeWishlistPlaceIdentities,clearLegacyPlaceText} from './wishlist-place-selection.mjs';
import {initializeWishlistSources} from './wishlist-source-store.mjs';
import {SUPPORT_ERASURE_TABLES,supportErasurePresent,eraseSupportOwnerRows,supportErasureOwnerIds} from './privacy-support-erasure.mjs';
const fail=code=>Object.assign(Error(code),{code});
const ownedTables=['owned_generation_queue','owned_generation_drafts','owned_privacy_exports','owned_confirmed_places','owned_wishlist_saved_labels','owned_wishlist_sources','owned_wishlist_place_identities','owned_wishlists','owned_wishlist_evidence','owned_wishlist_receipts','owned_booking_mail_aliases','owned_booking_messages','owned_booking_reply_reviews','owned_booking_requests','owned_booking_place_evidence','owned_booking_flight_correlations','owned_booking_state_correlations','owned_booking_inbox','owned_booking_mail_deliveries','owned_proposals','owned_trips','owned_preferences','owned_attempts','owned_sources','owned_privacy_requests'];
const expectedTables=new Set([...ownedTables,'session_accounts','account_sessions','privacy_erasure_receipts']);
const MAX_TIME=8640000000000000;
export function verifyFixtureErasureSchema(db){
 const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(row=>row.name);
 if(tables.some(name=>!expectedTables.has(name)&&!SUPPORT_ERASURE_TABLES.includes(name))||[...expectedTables].filter(x=>x!=='privacy_erasure_receipts').some(name=>!tables.includes(name))){throw fail('PRIVACY_ERASURE_SCHEMA_UNSUPPORTED')}
 supportErasurePresent(db);
}
export function fixtureErasureTransaction(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();db.exec('COMMIT');return result}
 catch(e){db.exec('ROLLBACK');throw e}
}
function initialize(db){
 fixtureErasureTransaction(db,()=>{
  initializeGenerationJobMetadata(db);
  initializeBookingPlaceEvidence(db);
  initializeFlightCorrelation(db);
  initializeBookingStateCorrelation(db);
  initializeWishlistPlaceIdentities(db);
  initializeWishlistSources(db);
  verifyFixtureErasureSchema(db);
  clearLegacyPlaceText(db);
  db.exec(`CREATE TABLE IF NOT EXISTS privacy_erasure_receipts(
   id TEXT PRIMARY KEY NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,
   created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,executed_at INTEGER,
   retained_until INTEGER NOT NULL,account_fingerprint TEXT);
   CREATE INDEX IF NOT EXISTS privacy_erasure_expiry ON privacy_erasure_receipts(retained_until);`);
  // A stale trusted store connection cannot insert or update private rows
  // after the account is disabled or erased. Only this fixture opts in.
  for(const table of ownedTables){
   for(const action of ['INSERT','UPDATE']){
    db.exec(`CREATE TRIGGER IF NOT EXISTS privacy_live_${table}_${action}
      BEFORE ${action} ON ${table} WHEN NOT EXISTS
      (SELECT 1 FROM session_accounts WHERE id=NEW.owner_id AND enabled=1)
      BEGIN SELECT RAISE(ABORT,'PRIVACY_ACCOUNT_NOT_LIVE'); END;`);
   }
  }
 });
}
function expires(at){
 const d=new Date(at);d.setUTCFullYear(d.getUTCFullYear()+3);
 const end=d.getTime();
 if(!Number.isSafeInteger(end)||end>MAX_TIME){throw fail('PRIVACY_CLOCK_INVALID')}
 return end;
}
function claim(db,id,at,journal){
 return fixtureErasureTransaction(db,()=>{
  verifyFixtureErasureSchema(db);
  const row=db.prepare("SELECT * FROM owned_privacy_requests WHERE id=? AND kind='delete' AND status IN ('received','in_progress') AND created_at<=? AND updated_at<=?").get(id,at-PRIVACY_GRACE_MS,at);
  if(!row){return null}
  // Persist the due intent while the request is locked, before committing
  // the local claim. A crash between databases cannot lose the intent.
  const claimedAt=journal.claim({id:row.id,ownerId:row.owner_id,createdAt:row.created_at,claimedAt:row.status==='received'?at:row.updated_at});
  if(row.status==='received'){
   db.prepare("UPDATE owned_privacy_requests SET status='in_progress',updated_at=? WHERE id=? AND status='received'").run(claimedAt,id);
   db.prepare('UPDATE session_accounts SET enabled=0 WHERE id=?').run(row.owner_id);
  }
  return row;
 });
}
function archive(db,row,requests,at,key){
 const insert=db.prepare('INSERT INTO privacy_erasure_receipts VALUES(?,?,?,?,?,?,?,?)');
 const fingerprint=accountFingerprint(key,row.owner_id);
 const retainedUntil=expires(at);
 for(const request of requests){
  const isDelete=request.id===row.id;
  let status=request.status;
  if(isDelete){status='completed'}
  else if(['received','in_progress'].includes(status)){status='cancelled'}
  insert.run(request.id,request.kind,status,request.created_at,isDelete||status!==request.status?at:request.updated_at,isDelete?at:null,retainedUntil,isDelete?fingerprint:null);
 }
}
export function eraseFixtureOwnerRows(db,ownerId){
 eraseSupportOwnerRows(db,ownerId);
 for(const table of ownedTables){db.prepare('DELETE FROM '+table+' WHERE owner_id=?').run(ownerId)}
 db.prepare('DELETE FROM account_sessions WHERE account_id=?').run(ownerId);
 db.prepare('DELETE FROM session_accounts WHERE id=?').run(ownerId);
}
export function fixtureOwnerIds(db){
 const query=[...ownedTables.map(table=>'SELECT owner_id AS id FROM '+table),'SELECT id FROM session_accounts','SELECT account_id AS id FROM account_sessions'].join(' UNION ');
 return [...new Set([...db.prepare(query).all().map(row=>row.id),...supportErasureOwnerIds(db)])];
}
function erase(db,row,at,key){
 fixtureErasureTransaction(db,()=>{
  verifyFixtureErasureSchema(db);
  const current=db.prepare("SELECT * FROM owned_privacy_requests WHERE id=? AND status='in_progress' AND kind='delete'").get(row.id);
  if(!current||current.owner_id!==row.owner_id){throw fail('PRIVACY_ERASURE_CLAIM_LOST')}
  if(db.prepare('SELECT enabled FROM session_accounts WHERE id=?').get(row.owner_id)?.enabled===1){throw fail('PRIVACY_ERASURE_ACCOUNT_LIVE')}
  const requests=db.prepare('SELECT * FROM owned_privacy_requests WHERE owner_id=?').all(row.owner_id);
  archive(db,row,requests,at,key);
  eraseFixtureOwnerRows(db,row.owner_id);
 });
}
export function openFixtureDeletionRunner(path,{clock=Date.now,key,journalPath,createJournal=false}={}){
 if(!Buffer.isBuffer(key)||key.length!==32){throw fail('PRIVACY_ERASURE_KEY_REQUIRED')}
 const secret=Buffer.from(key),db=new DatabaseSync(path);
 let journal;
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON');initialize(db);
  journal=openErasureJournal(journalPath,{key:secret,create:createJournal,excludePath:path});
 }catch(e){db.close();journal?.close();secret.fill(0);throw e}
 return Object.freeze({
  run(){
   const at=clock();
   if(!Number.isSafeInteger(at)||at<0){throw fail('PRIVACY_CLOCK_INVALID')}
   expires(at);
   verifyFixtureErasureSchema(db);
   purgeExpiredPrivacyExports(db,at);
   purgeExpiredGenerationDrafts(db,at);
   purgeExpiredBookingMessages(db,at);
   db.prepare('DELETE FROM privacy_erasure_receipts WHERE retained_until<=?').run(at);
   for(const receipt of db.prepare("SELECT id,executed_at FROM privacy_erasure_receipts WHERE kind='delete' AND status='completed'").all()){
    journal.complete(receipt.id,receipt.executed_at);
   }
   journal.prune(at);
   const due=db.prepare("SELECT id FROM owned_privacy_requests WHERE kind='delete' AND status IN ('received','in_progress') AND created_at<=? AND updated_at<=? ORDER BY created_at,id LIMIT 100").all(at-PRIVACY_GRACE_MS,at);
   let completed=0,failed=0;
   for(const candidate of due){
    try{
     const row=claim(db,candidate.id,at,journal);
     if(row){
      erase(db,row,at,secret);
      journal.complete(row.id,at);
      completed++;
     }
    }catch{failed++}
   }
   return {completed,failed};
  },
  close(){journal.close();db.close();secret.fill(0)}
 });
}
