import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
import {ownedTripRecordReader,isNativeReferenceTrip,isNonLegacyTrip} from './owned-trip-record-reader.mjs';
import {initializeGenerationJobMetadata,generationJobAccess} from './generation-job-store.mjs';
import {isNativeReferenceDraft} from './reference-native-snapshot.mjs';
import {generationQueueAccess} from './generation-queue-store.mjs';
import {initializeBookingMessages,bookingMessagesAccess} from './booking-message-store.mjs';
import {initializeBookingReplyReviews,bookingReplyReviewsAccess} from './booking-reply-review-store.mjs';
import {initializeBookingRequests,bookingRequestsAccess} from './booking-request-store.mjs';
import {preferencesAccess} from './traveler-preferences.mjs';
import {detectTripGaps} from './trip-gaps.mjs';
import {ownedReturnPlanPreview,ownedReturnPlanSnapshot} from './return-plan-owner.mjs';
import {initializeWishlists,wishlistAccess} from './wishlist.mjs';
import {initializeWishlistSources} from './wishlist-source-store.mjs';
import {initializeWishlistEvidence,wishlistEvidenceAccess} from './wishlist-evidence.mjs';
import {initializeWishlistReceipts,wishlistReceiptAccess} from './wishlist-receipts.mjs';
import {initializeBookingMailAliases,bookingMailAliasesAccess} from './booking-mail-aliases.mjs';
import {initializeBookingInbox,bookingInboxAccess,refreshBookingAssociations} from './booking-inbox.mjs';
import {initializeConfirmedPlaces,confirmedPlacesAccess} from './confirmed-places.mjs';
import {confirmedPlaceView} from './confirmed-place-view.mjs';
import {collectActivityCardEvidence,pruneActivityCardEvidence} from './activity-card-evidence.mjs';
import {initializePrivacyRequests,privacyRequestsAccess} from './privacy-requests.mjs';
import {initializePrivacyExports,privacyExportsAccess} from './privacy-exports.mjs';
import {generationExportReferences,readGenerationExport} from './generation-privacy-export.mjs';
// #19: opt-in persistent ownership store. ownerId MUST be resolved by trusted
// server authentication, not supplied by a traveler. No legacy migration here.
import {unifiedOwnedRead} from './unified-owned-read.mjs';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {makeTripRecord,projectTrip,appendTripNote} from './trip-model.mjs';
import {recordSupportApproval} from './support-approval.mjs';
const fail=code=>Object.assign(Error(code),{code});
const validOwner=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x);

export function openOwnedStore(path,{ownerId,clock=Date.now,messageCrypto}={}){
 if(!validOwner(ownerId))throw fail('OWNED_STORE_IDENTITY_REQUIRED');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
   // Never guess ownership of legacy trips, even in an otherwise empty DB.
   if(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('trips','proposals','generation_attempts','research_sources','traveler_preferences')").get())throw fail('OWNED_STORE_LEGACY_MIGRATION_REQUIRED');
   db.exec(`
    CREATE TABLE IF NOT EXISTS owned_trips(
      id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL,
      UNIQUE(owner_id,id));
    CREATE INDEX IF NOT EXISTS owned_trip_owner ON owned_trips(owner_id);
    CREATE TABLE IF NOT EXISTS owned_proposals(
      owner_id TEXT NOT NULL,id TEXT NOT NULL,trip_id TEXT NOT NULL,base_revision INTEGER NOT NULL,body TEXT NOT NULL,
      PRIMARY KEY(owner_id,id),FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS owned_attempts(
      owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),
      PRIMARY KEY(owner_id,id));
    CREATE TABLE IF NOT EXISTS owned_sources(
      owner_id TEXT NOT NULL,destination TEXT NOT NULL,url TEXT NOT NULL,title TEXT NOT NULL,last_seen TEXT NOT NULL,
      PRIMARY KEY(owner_id,destination,url));
    CREATE TABLE IF NOT EXISTS owned_preferences(owner_id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL CHECK(revision>=1), body TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS owned_trip_owner_immutable BEFORE UPDATE OF owner_id ON owned_trips
      WHEN NEW.owner_id<>OLD.owner_id BEGIN SELECT RAISE(ABORT,'owner immutable'); END;
   `);
   initializeGenerationJobMetadata(db);
   initializeWishlists(db,true);
   initializeWishlistSources(db);
   initializeWishlistEvidence(db,true);
   initializeWishlistReceipts(db,true);
   initializeBookingMailAliases(db);
   initializeBookingInbox(db);
   initializeBookingRequests(db);
   initializeBookingReplyReviews(db);
   initializeBookingMessages(db);
   initializePrivacyRequests(db);
   initializePrivacyExports(db);
   initializeConfirmedPlaces(db);
   db.exec('COMMIT');
  }catch(e){db.exec('ROLLBACK');throw e}
 }catch(e){db.close();throw e}
 const records=ownedTripRecordReader(db,ownerId);
 const getRecord=records.legacy;
 const recordFor=(trip,notes=[],choices=[])=>{
  if(!trip||Object.hasOwn(trip,'ownerId')||Object.hasOwn(trip,'owner_id'))throw fail('OWNED_STORE_CLIENT_OWNER_FORBIDDEN');
  return makeTripRecord(trip,notes,choices);
 };
 const write=(record,rev)=>{
  const current=getRecord(record.trip.id);
  const retained=pruneActivityCardEvidence(record.trip,current?.cardEvidence??[]);
  if(retained.length){record.cardEvidence=retained}
  const changed=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?').run(record.trip.revision,JSON.stringify(record),ownerId,record.trip.id,rev).changes===1;
  if(changed){places.prune(record.trip);refreshBookingAssociations(db,ownerId)}
  return changed;
 };
 const writeAtomic=(record,rev)=>{
  db.exec('BEGIN IMMEDIATE');
  try{const changed=write(record,rev);db.exec('COMMIT');return changed}
  catch(e){db.exec('ROLLBACK');throw e}
 };
 const insert=record=>db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)').run(record.trip.id,ownerId,record.trip.revision,JSON.stringify(record));
 const preferences=preferencesAccess(db,ownerId,true);
 const wishlists=wishlistAccess(db,ownerId,{owned:true,clock});
 const wishlistEvidence=wishlistEvidenceAccess(db,ownerId,{owned:true});
 const wishlistReceipts=wishlistReceiptAccess(db,ownerId,{owned:true});
 const bookingMail=bookingMailAliasesAccess(db,ownerId,{clock});
 const bookingInbox=bookingInboxAccess(db,ownerId,{clock});
 const bookingRequests=bookingRequestsAccess(db,ownerId,{clock});
 const bookingReplyReviews=bookingReplyReviewsAccess(db,ownerId,{clock});
 const bookingMessages=bookingMessagesAccess(db,ownerId,{clock,crypto:messageCrypto});
 const places=confirmedPlacesAccess(db,ownerId,{clock});
 const readModel=record=>confirmedPlaceView(projectTrip(record),places.list(record.trip));
 const requests=privacyRequestsAccess(db,ownerId,{clock});
 const snapshot=()=>{
  const trips=records.list().sort((a,b)=>a.trip.id<b.trip.id?-1:Number(a.trip.id>b.trip.id));
  const confirmedPlaces=trips.filter(record=>!isNonLegacyTrip(record)).flatMap(record=>places.list(record.trip).map(row=>({tripId:record.trip.id,...row})));
  const lists=trips.map(record=>wishlists.readWishlist(record.trip.id)).filter(list=>list.revision>0);
  const mailAliases=bookingMail.bookingMailAliasMetadata(),inboxItems=bookingInbox.listBookingInboxItems(),bookingRequestItems=bookingRequests.listBookingRequests(),bookingReplyReviewItems=bookingReplyReviews.listBookingReplyReviews(),bookingMessageIds=bookingMessages.bookingMessageIdsForExport();
  const bookingPlaceEvidence=bookingInbox.listBookingPlaceEvidence();
  return {version:1,scope:'saved_trips_and_preferences',trips,preferences:preferences.getPreferences(),confirmedPlaces,...(bookingPlaceEvidence.length?{bookingPlaceEvidence}:{}),...(lists.length?{wishlists:lists}:{}),...(mailAliases.length?{mailAliases}:{}),...(inboxItems.length?{inboxItems}:{}),...(bookingRequestItems.length?{bookingRequestItems}:{}),...(bookingReplyReviewItems.length?{bookingReplyReviewItems}:{}),...(bookingMessageIds.length?{bookingMessageIds}:{})};
 };
 const exports=privacyExportsAccess(db,ownerId,{clock,requests,snapshot:()=>{
  const data=snapshot();
  if(data.trips.some(record=>isNativeUnifiedTrip(record))){throw fail('UNIFIED_PRIVACY_EXPORT_CONTRACT_REQUIRED')}
  if(data.trips.some(record=>isNativeReferenceTrip(record))){throw fail('REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED')}
  return data;
 },readBookingMessages:bookingMessages.readExportBookingMessages,readBookingPlaceEvidence:()=>bookingInbox.listBookingPlaceEvidence(),generationReferences:at=>generationExportReferences(db,ownerId,at),readGenerationData:(refs,at)=>{
  const data=readGenerationExport(db,ownerId,refs,at);
  if(data.generationDrafts.some(draft=>Object.hasOwn(draft,'referencePlan'))){throw fail('REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED')}
  if(data.generationDrafts.some(draft=>Object.hasOwn(draft,'journey'))){throw fail('REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED')}
  return data;
 }});
 return Object.freeze({
  ...preferences,
  ...wishlists,
  readWishlistEvidence:wishlistEvidence.read,
  writeWishlistEvidence:wishlistEvidence.write,
  removeWishlistEvidence:wishlistEvidence.remove,
  findWishlistReceipt:wishlistReceipts.find,
  insertWishlistReceiptInTransaction:wishlistReceipts.insertInTransaction,
  ...bookingMail,
  ...bookingInbox,
  ...bookingRequests,
  ...bookingReplyReviews,
  ...bookingMessages,
  ...generationJobAccess(db,ownerId,{clock}),
  ...generationQueueAccess(db,ownerId,{clock}),
  listConfirmedPlaces:id=>{const record=getRecord(id);return record?places.list(record.trip):[]},
  // Internal only. The trusted service supplies request-local provider evidence.
  previewReturnPlan:(id,request,evidence)=>ownedReturnPlanPreview(db,ownerId,id,request,evidence,{getRecord,places,preferences,clock}),
  readReturnPlanRouting:(id,request,evidence)=>ownedReturnPlanSnapshot(db,ownerId,id,request,evidence,{getRecord,places,preferences,clock}),
  // Internal prefill only; the traveler still explicitly confirms the displayed departure.
  prepareReturnDeparture:(id,request,airportIdentity)=>ownedReturnPlanSnapshot(db,ownerId,id,request,{airportIdentity},{getRecord,places,preferences,clock}).departureReview,
  forgetObsoleteConfirmedPlace:(id,revision,expected)=>places.forgetObsolete(id,revision,expected),
  // Internal, owner-scoped snapshot, not a complete account export.
  // A trusted caller must authenticate the requester before opening the store.
  exportTravelSnapshot:()=>{
   db.exec('BEGIN');
   try{
    const data=snapshot();
    db.exec('COMMIT');
    return data;
   }catch(e){
    db.exec('ROLLBACK');
    throw e;
   }
  },
  claimGeneration:(id,at)=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const count=Number(db.prepare('SELECT COUNT(*) AS n FROM owned_attempts WHERE owner_id=?').get(ownerId).n);
    if(count>=10000)throw fail('GENERATION_LEDGER_CAPACITY');
    const r=db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status) VALUES(?,?,?,'started') ON CONFLICT(owner_id,id) DO NOTHING").run(ownerId,id,at);
    db.exec('COMMIT');return r.changes===1;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  finishGeneration:(id,status,executionToken=null)=>{
   if(!['draft_ready','blocked'].includes(status)||db.prepare("UPDATE owned_attempts SET status=?,resume_input=NULL,resume_expires_at=NULL,execution_token=NULL WHERE owner_id=? AND id=? AND status='started' AND execution_token IS ? AND NOT EXISTS(SELECT 1 FROM owned_generation_queue q WHERE q.owner_id=owned_attempts.owner_id AND q.id=owned_attempts.id)").run(status,ownerId,id,executionToken).changes!==1)throw fail('GENERATION_LEDGER_CONFLICT');
  },
  createGeneratedTrip:(requestId,t,rev,choices,affected,confirmedPlaces,evidenceRecords=[],expectedFingerprint)=>{
   if(!Number.isSafeInteger(rev)||rev<1||t.revision!==rev+1)return false;
   const record=recordFor(t,[],choices);
   const evidence=collectActivityCardEvidence(t,evidenceRecords);
   if(evidence.length){record.cardEvidence=evidence}
   db.exec('BEGIN IMMEDIATE');
   try{
    const body=db.prepare('SELECT body FROM owned_generation_drafts WHERE owner_id=? AND id=?').get(ownerId,requestId);
    if(body&&createHash('sha256').update(body.body).digest('hex')!==expectedFingerprint){db.exec('ROLLBACK');return false}
    if(body&&isNativeReferenceDraft(JSON.parse(body.body))){db.exec('ROLLBACK');return false}
    if(db.prepare("UPDATE owned_attempts SET status='saved',result_trip_id=?,result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND (input_fingerprint IS NULL OR (result_trip_id=? AND result_revision=? AND result_expires_at>? AND EXISTS(SELECT 1 FROM owned_generation_drafts d WHERE d.owner_id=owned_attempts.owner_id AND d.id=owned_attempts.id)))").run(t.id,ownerId,requestId,t.id,rev,clock()).changes!==1){db.exec('ROLLBACK');return false}
    insert(record);
    refreshBookingAssociations(db,ownerId);
    if(confirmedPlaces!==undefined){places.replaceApproved(t,affected,confirmedPlaces)}
    db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?').run(ownerId,requestId);
    db.exec('COMMIT');return true;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  // Internal owner-scoped read; the public gaps operation remains proposed.
  getTripGaps:id=>{
   const record=getRecord(id);
   if(!record){return null}
   const items=db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND trip_id=?').all(ownerId,id).map(row=>JSON.parse(row.body));
   return detectTripGaps(record.trip,{items,now:clock()});
  },
  listTransportChoices:id=>getRecord(id)?.transportChoices??[],
  get:id=>getRecord(id)?.trip??null,
  getModel:id=>{const r=getRecord(id);return r?readModel(r):null},
  // Transitional legacy view; the version-aware internal list below retains all records.
  list:()=>records.list().filter(record=>!isNonLegacyTrip(record)).map(record=>record.trip),
  ...unifiedOwnedRead(db,ownerId),
  listStoredTripRecords:()=>records.list(),
  readStoredTripRecord:id=>records.read(id),
  create:t=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const result=insert(recordFor(t));
    refreshBookingAssociations(db,ownerId);
    db.exec('COMMIT');return result;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  save:(t,rev)=>{
   const r=getRecord(t.id);
   if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;
   return writeAtomic(recordFor(t,r.notes),rev);
  },
  // alsoInTransaction(t), when given, runs inside the same transaction after the schedule write and
  // before COMMIT (#605: wishlist removal and receipt). If it throws, nothing is kept.
  saveRouteReviewed:(t,rev,choices,proposalId,affected,confirmedPlaces,reused,alsoInTransaction)=>{
   db.exec('BEGIN IMMEDIATE');
   try{
    const r=getRecord(t.id);
    if(!r||r.trip.revision!==rev||t.revision!==rev+1){db.exec('ROLLBACK');return false}
    if(reused?.length){
     const saved=places.list(r.trip);
     if(reused.some(row=>!saved.some(s=>s.dayId===row.dayId&&s.stopId===row.stopId&&s.placeId===row.placeId&&s.savedAt===row.savedAt&&s.label===row.label))){db.exec('ROLLBACK');return false}
    }
    const retained=affected===undefined?[]:(r.transportChoices??[]).filter(c=>!affected.includes(c.dayId));
    if(!write(recordFor(t,r.notes,[...retained,...choices]),rev)){db.exec('ROLLBACK');return false}
    if(confirmedPlaces!==undefined){places.replaceApproved(t,affected,confirmedPlaces)}
    recordSupportApproval(db,{ownerId,tripId:t.id,proposalId,baseRevision:rev,appliedRevision:t.revision,at:clock()});
    alsoInTransaction?.(t);
    db.exec('COMMIT');return true;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  saveActiveReviewed:(t,rev,dayId,choices)=>{
   const r=getRecord(t.id);if(!r||r.trip.revision!==rev||t.revision!==rev+1)return false;
   return writeAtomic(recordFor(t,r.notes,[...(r.transportChoices??[]).filter(c=>c.dayId!==dayId),...choices]),rev);
  },
  addNote:(id,input,noteId)=>{
   const r=getRecord(id);if(!r)throw fail('TRIP_NOT_FOUND');
   const next=appendTripNote(r,input,noteId);
   if(!writeAtomic(next,r.trip.revision))throw fail('TRIP_REVISION_CONFLICT');
   return {trip:next.trip,model:readModel(next)};
  },
  putProposal:(id,t,p)=>{
   const r=getRecord(t.id);
   if(!r)throw fail('TRIP_NOT_FOUND');
   if(r.trip.revision!==t.revision)throw fail('TRIP_REVISION_CONFLICT');
   return db.prepare('INSERT INTO owned_proposals VALUES(?,?,?,?,?)').run(ownerId,id,t.id,t.revision,JSON.stringify(p));
  },
  getProposal:(id,tid)=>{
   const row=db.prepare('SELECT body FROM owned_proposals WHERE owner_id=? AND id=? AND trip_id=?').get(ownerId,id,tid);
   return row?JSON.parse(row.body):null;
  },
  rememberSources:(destination,sources,at)=>{
   const put=db.prepare('INSERT INTO owned_sources VALUES(?,?,?,?,?) ON CONFLICT(owner_id,destination,url) DO UPDATE SET title=excluded.title,last_seen=excluded.last_seen');
   for(const s of sources)put.run(ownerId,destination,s.url,s.title??'',at);
  },
  listSources:destination=>db.prepare('SELECT url,title,last_seen FROM owned_sources WHERE owner_id=? AND destination=? ORDER BY last_seen DESC,url LIMIT 100').all(ownerId,destination),
  ...requests,
  ...exports,
  close:()=>db.close()
 });
}
