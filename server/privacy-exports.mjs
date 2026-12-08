// Owner-only export, generated and stored in the same SQLite transaction as
// completion of its request. No provider calls, mail delivery, or bearer tokens.
import {PRIVACY_GRACE_MS} from './privacy-requests.mjs';
import {pruneActivityCardEvidence} from './activity-card-evidence.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const MAX_BYTES=16*1024*1024,MAX_TIME=8640000000000000;
export function initializePrivacyExports(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_privacy_exports(
 request_id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,
 expires_at INTEGER NOT NULL,body TEXT NOT NULL,
 FOREIGN KEY(request_id) REFERENCES owned_privacy_requests(id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_privacy_export_expiry ON owned_privacy_exports(expires_at);`);
}
const pick=(obj,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]]));
const activity=a=>pick(a,['id','title','place','start','duration','earliest','latest','fixed','completed','bookingKey','bookingEvidence','provenance']);
function exportDay(day){
 const out={...pick(day,['id','date','zone','startPlace','endPlace','start','end','mode']),activities:day.activities.map(activity)};
 if(day.activeResume){out.activeResume=pick(day.activeResume,['departure','afterActivityId'])}
 if(day.skippedActivities){out.skippedActivities=day.skippedActivities.map(x=>({activity:activity(x.activity),provenance:x.provenance}))}
 return out;
}
function exportTrip(record){
 const t=record.trip;
 const trip={...pick(t,['id','revision','destination','destinationCity','destinationCountry']),days:t.days.map(exportDay),routes:[]};
 if(t.travelers){trip.travelers=pick(t.travelers,['adults','children'])}
 if(t.lodgingPlan){trip.lodgingPlan={status:t.lodgingPlan.status,stays:t.lodgingPlan.stays.map(s=>pick(s,['id','name','place','checkInDate','checkOutDate','checkInMinute','checkOutMinute']))}}
 if(t.bookingHistory){trip.bookingHistory=t.bookingHistory.map(h=>({...pick(h,['bookingKey','activityId','serviceType','status','sourceRef','signature','recordedAt','evidence','linkedActivity']),service:h.service?pick(h.service,['dayId','title','place','start','duration']):null}))}
 const cardEvidence=pruneActivityCardEvidence(t,record.cardEvidence??[]);
 return {...pick(record,['schemaVersion','kind']),trip,...(cardEvidence.length?{cardEvidence}:{}),notes:record.notes.map(n=>pick(n,['id','dayId','text','minute','provenance'])),...(record.transportChoices?{transportChoices:record.transportChoices.map(c=>pick(c,['dayId','transitionId','mode']))}:{})};
}
function checkedTime(clock){
 const at=clock();
 if(!Number.isSafeInteger(at)||at<0||at>MAX_TIME-PRIVACY_GRACE_MS){throw fail('PRIVACY_CLOCK_INVALID',500)}
 return at;
}
// Trusted maintenance code may purge all expired payloads; no owner data returned.
export function purgeExpiredPrivacyExports(db,at){
 if(!Number.isSafeInteger(at)||at<0){throw fail('PRIVACY_CLOCK_INVALID',500)}
 return db.prepare('DELETE FROM owned_privacy_exports WHERE expires_at<=?').run(at).changes;
}
export function privacyExportsAccess(db,ownerId,{clock,requests,snapshot,readBookingMessages,readBookingPlaceEvidence,generationReferences,readGenerationData}){
 const complete=db.prepare("UPDATE owned_privacy_requests SET status='completed',updated_at=? WHERE owner_id=? AND id=? AND kind='export' AND status='received' AND created_at<=?");
 const read=db.prepare("SELECT status,kind,updated_at FROM owned_privacy_requests WHERE owner_id=? AND id=?");
 const insert=db.prepare('INSERT INTO owned_privacy_exports(request_id,owner_id,expires_at,body) VALUES(?,?,?,?)');
 const payload=db.prepare('SELECT expires_at,body FROM owned_privacy_exports WHERE owner_id=? AND request_id=?');
 const removeExpired=db.prepare('DELETE FROM owned_privacy_exports WHERE owner_id=? AND expires_at<=?');
 return Object.freeze({
  generatePrivacyExport(input){
   if(input?.kind!=='export'){throw fail('PRIVACY_REQUEST_INVALID',400)}
   db.exec('BEGIN IMMEDIATE');
   try{
    const receipt=requests.receivePrivacyRequest(input),at=checkedTime(clock);
    if(complete.run(at,ownerId,receipt.id,at).changes!==1){throw fail('PRIVACY_EXPORT_CONFLICT',409)}
    const data=snapshot(),history=requests.listPrivacyRequests(),generationRefs=generationReferences?.(at);
    // Account creation time is not recorded by the current synthetic registry.
    const body=JSON.stringify({version:1,generatedAt:new Date(at).toISOString(),scope:'traveler_account',account:{id:ownerId,createdAt:null},trips:data.trips.map(record=>{const wishlist=data.wishlists?.find(list=>list.tripId===record.trip.id);return {...exportTrip(record),...(wishlist?{wishlist}:{})}}),preferences:data.preferences,confirmedPlaces:data.confirmedPlaces.map(row=>pick(row,['tripId','dayId','stopId','placeId','savedAt'])),privacyRequests:history,...(data.mailAliases?.length?{mailAliases:data.mailAliases}:{}),...(data.inboxItems?.length?{bookingInboxItems:data.inboxItems}:{}),...(data.bookingPlaceEvidence?.length?{bookingPlaceRefs:data.bookingPlaceEvidence.map(row=>row.bookingItemId)}:{}),...(data.bookingRequestItems?.length?{bookingRequests:data.bookingRequestItems}:{}),...(data.bookingReplyReviewItems?.length?{bookingReplyReviews:data.bookingReplyReviewItems}:{}),...(data.bookingMessageIds?.length?{bookingMessageIds:data.bookingMessageIds}:{}),...(generationRefs&&(generationRefs.pending.length||generationRefs.drafts.length)?{generationRefs}:{})});
    if(Buffer.byteLength(body)>MAX_BYTES){throw fail('PRIVACY_EXPORT_TOO_LARGE',413)}
    removeExpired.run(ownerId,at);
    insert.run(receipt.id,ownerId,at+PRIVACY_GRACE_MS,body);
    db.exec('COMMIT');
    return history.find(row=>row.id===receipt.id);
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  readPrivacyExport(id){
   if(typeof id!=='string'||id.length>128){throw fail('PRIVACY_EXPORT_NOT_FOUND',404)}
   const at=checkedTime(clock);
   removeExpired.run(ownerId,at);
   const row=read.get(ownerId,id);
   if(row?.kind!=='export'||row.status!=='completed'){throw fail('PRIVACY_EXPORT_NOT_FOUND',404)}
   if(at>=row.updated_at+PRIVACY_GRACE_MS){throw fail('PRIVACY_EXPORT_EXPIRED',410)}
   const stored=payload.get(ownerId,id);
   if(!stored||stored.expires_at!==row.updated_at+PRIVACY_GRACE_MS){throw fail('PRIVACY_EXPORT_NOT_FOUND',404)}
   const result=JSON.parse(stored.body);
   if(Object.hasOwn(result,'bookingMessageIds')){
    if(typeof readBookingMessages!=='function'){throw fail('BOOKING_MESSAGE_CRYPTO_REQUIRED',503)}
    const messages=readBookingMessages(result.bookingMessageIds,at);
    delete result.bookingMessageIds;
    result.bookingMessages=messages;
   }
   if(Object.hasOwn(result,'bookingPlaceRefs')){
    if(typeof readBookingPlaceEvidence!=='function'){throw fail('BOOKING_PLACE_EXPORT_UNAVAILABLE',503)}
    const ids=new Set(result.bookingPlaceRefs);
    result.bookingPlaceEvidence=readBookingPlaceEvidence().filter(row=>ids.has(row.bookingItemId));
    delete result.bookingPlaceRefs;
   }
   if(Object.hasOwn(result,'generationRefs')){
    if(typeof readGenerationData!=='function'){throw fail('GENERATION_EXPORT_UNAVAILABLE',503)}
    const generation=readGenerationData(result.generationRefs,at);
    delete result.generationRefs;
    Object.assign(result,generation);
   }
   if(Buffer.byteLength(JSON.stringify(result))>MAX_BYTES){throw fail('PRIVACY_EXPORT_TOO_LARGE',413)}
   return result;
  }
 });
}
