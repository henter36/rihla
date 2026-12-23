// Offline sanitization of a staged synthetic backup, NOT a live database
// switch or a production backup scheduler. Operator supplies a trusted
// creation time and the authoritative independent erasure journal.
import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';
import {openErasureJournal,accountFingerprint} from './privacy-erasure-journal.mjs';
import {initializeGenerationJobMetadata,discardRestoredGenerationDrafts} from './generation-job-store.mjs';
import {purgeExpiredPrivacyExports} from './privacy-exports.mjs';
import {initializeBookingMailAliases} from './booking-mail-aliases.mjs';
import {initializeBookingMessages,purgeExpiredBookingMessages} from './booking-message-store.mjs';
import {initializeBookingReplyReviews,freezeRestoredBookingReplyReviews} from './booking-reply-review-store.mjs';
import {initializeBookingRequests,freezeRestoredBookingRequests} from './booking-request-store.mjs';
import {initializeBookingInbox} from './booking-inbox.mjs';
import {initializeWishlistPlaceIdentities,clearLegacyPlaceText} from './wishlist-place-selection.mjs';
import {initializeWishlistSources,purgeExpiredWishlistSources} from './wishlist-source-store.mjs';
import {verifyFixtureErasureSchema,fixtureErasureTransaction,eraseFixtureOwnerRows,fixtureOwnerIds} from './privacy-delete-runner.mjs';
export const PRIVATE_BACKUP_MAX_MS=35*86400000;
const fail=code=>Object.assign(Error(code),{code});
function validateAge(createdAt,now){
 if(!Number.isSafeInteger(createdAt)||createdAt<0||!Number.isSafeInteger(now)||now<createdAt||now-createdAt>PRIVATE_BACKUP_MAX_MS){throw fail('PRIVACY_BACKUP_AGE_INVALID')}
}
function fingerprints(journal,now){
 const entries=journal.list();
 for(const row of entries){
  if(!/^[a-f0-9]{64}$/.test(row.account_fingerprint)||!Number.isSafeInteger(row.claimed_at)||row.claimed_at>now||row.completed_at!==null&&(!Number.isSafeInteger(row.completed_at)||row.completed_at<row.claimed_at||row.completed_at>now)){throw fail('ERASURE_JOURNAL_RECORD_INVALID')}
 }
 return new Set(entries.map(row=>row.account_fingerprint));
}
export function sanitizeFixtureBackup(stagedPath,{backupCreatedAt,now=Date.now(),journalPath,key}={}){
 validateAge(backupCreatedAt,now);
 if(typeof stagedPath!=='string'||!stagedPath||stagedPath===':memory:'||!statSync(stagedPath).isFile()){throw fail('PRIVACY_BACKUP_FILE_INVALID')}
 // Opening an existing journal is mandatory. Never silently create a new
 // empty journal when preparing a restore.
 const journal=openErasureJournal(journalPath,{key,excludePath:stagedPath});
 let db;
 try{
  const erased=fingerprints(journal,now);
  db=new DatabaseSync(stagedPath);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON');
  return fixtureErasureTransaction(db,()=>{
   // Recognized additive migration for snapshots predating mail aliases.
   initializeBookingMailAliases(db);
   initializeBookingInbox(db);
   initializeBookingRequests(db);
   initializeBookingReplyReviews(db);
   initializeBookingMessages(db);
   initializeGenerationJobMetadata(db);
   initializeWishlistPlaceIdentities(db);
   initializeWishlistSources(db);
   verifyFixtureErasureSchema(db);
   const integrity=db.prepare('PRAGMA integrity_check').all();
   if(integrity.length!==1||Object.values(integrity[0])[0]!=='ok'){throw fail('PRIVACY_BACKUP_INTEGRITY_FAILED')}
   let removed=0;
   for(const ownerId of fixtureOwnerIds(db)){
    if(erased.has(accountFingerprint(key,ownerId))){
     eraseFixtureOwnerRows(db,ownerId);removed++;
    }
   }
   // Restoring old session state could undo logout or revocation. Require
   // all surviving users to authenticate again before service resumes.
   const revokedSessions=db.prepare('DELETE FROM account_sessions').run().changes;
   // Restoring a snapshot must not revive disabled forwarding addresses.
   db.prepare('DELETE FROM owned_booking_mail_aliases').run();
   discardRestoredGenerationDrafts(db);
   freezeRestoredBookingRequests(db);
   freezeRestoredBookingReplyReviews(db);
   clearLegacyPlaceText(db);
   purgeExpiredWishlistSources(db,now);
   purgeExpiredPrivacyExports(db,now);
   purgeExpiredBookingMessages(db,now);
   if(db.prepare('PRAGMA foreign_key_check').get()){throw fail('PRIVACY_BACKUP_INTEGRITY_FAILED')}
   return {removedAccounts:removed,revokedSessions};
  });
 }finally{db?.close();journal.close()}
}
