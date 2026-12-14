import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
import {isNativeReferenceTrip} from './owned-trip-record-reader.mjs';
// Owner-scoped encrypted correspondence. No HTML rendering, network calls
// or raw message logging. Metadata and opaque dedup keys are not secrets.
// Retention is provisionally calculated at end of final UTC calendar date.
import {randomUUID} from 'node:crypto';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
const DAY=86400000,MAX_TIME=8640000000000000;
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(x);
const fingerprint=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=MAX_TIME;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const safeText=(x,max)=>typeof x==='string'&&x.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x);
function checkedContent(input){
 if(!exact(input,['requestId','messageKey','direction','subject','text','language'])||!identifier(input.requestId)||!fingerprint(input.messageKey)||!['sent','received'].includes(input.direction)){throw fail('BOOKING_MESSAGE_INVALID',400)}
 if(!safeText(input.text,24000)||!input.text.trim()||input.subject!==null&&!safeText(input.subject,300)||input.language!==null&&!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(input.language)){throw fail('BOOKING_MESSAGE_INVALID',400)}
 const value=JSON.stringify({subject:input.subject,text:input.text,language:input.language});
 if(Buffer.byteLength(value)>64000){throw fail('BOOKING_MESSAGE_TOO_LARGE',413)}
 return value;
}
export function initializeBookingMessages(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_messages(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,request_id TEXT NOT NULL,message_key TEXT NOT NULL,
 direction TEXT NOT NULL CHECK(direction IN ('sent','received')),created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,
 envelope TEXT NOT NULL,PRIMARY KEY(owner_id,id),UNIQUE(owner_id,request_id,message_key),
 FOREIGN KEY(owner_id,request_id) REFERENCES owned_booking_requests(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_booking_message_expiry ON owned_booking_messages(expires_at);
 CREATE INDEX IF NOT EXISTS owned_booking_message_request ON owned_booking_messages(owner_id,request_id,created_at);`);
}
export function purgeExpiredBookingMessages(db,now){
 if(!time(now)){throw fail('BOOKING_MESSAGE_CLOCK_INVALID',500)}
 return db.prepare('DELETE FROM owned_booking_messages WHERE expires_at<=?').run(now).changes;
}
function context(row){
 return {ownerId:row.owner_id,requestId:row.request_id,messageId:row.id,direction:row.direction==='sent'?'outgoing':'incoming',createdAt:row.created_at,expiresAt:row.expires_at};
}
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
}
function retention(trip,now){
 const date=trip?.days?.at(-1)?.date,expiry=Date.parse(date)+91*DAY;
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!time(expiry)||expiry<=now){throw fail('BOOKING_MESSAGE_RETENTION_EXPIRED')}
 return expiry;
}
export function bookingMessagesAccess(db,ownerId,{clock=Date.now,crypto}={}){
 const read=db.prepare('SELECT * FROM owned_booking_messages WHERE owner_id=? AND id=?');
 const duplicate=db.prepare('SELECT * FROM owned_booking_messages WHERE owner_id=? AND request_id=? AND message_key=?');
 const request=db.prepare('SELECT trip_id,body FROM owned_booking_requests WHERE owner_id=? AND id=?');
 const byRequest=db.prepare('SELECT * FROM owned_booking_messages WHERE owner_id=? AND request_id=? AND expires_at>? ORDER BY created_at,id');
 const insert=db.prepare('INSERT INTO owned_booking_messages VALUES(?,?,?,?,?,?,?,?)');
 function now(){
  const at=clock();if(!time(at)){throw fail('BOOKING_MESSAGE_CLOCK_INVALID',500)}return at;
 }
 function cipher(){
  if(typeof crypto?.encrypt!=='function'||typeof crypto?.decrypt!=='function'){throw fail('BOOKING_MESSAGE_CRYPTO_REQUIRED',503)}
  return crypto;
 }
 function content(row,at){return cipher().decrypt(JSON.parse(row.envelope),context(row),{now:at})}
 function view(row,at){return {id:row.id,direction:row.direction,at:new Date(row.created_at).toISOString(),...JSON.parse(content(row,at))}}
 function ownedRequest(id,tripId){
  const item=request.get(ownerId,id);
  if(!item||tripId!==undefined&&item.trip_id!==tripId){throw fail('BOOKING_REQUEST_NOT_FOUND',404)}
  return item;
 }
 return Object.freeze({
  archiveBookingMessage(input){
   const value=checkedContent(input),at=now();
   return atomic(db,()=>{
    const current=ownedRequest(input.requestId),old=duplicate.get(ownerId,input.requestId,input.messageKey);
    if(old){
     if(old.direction!==input.direction||old.expires_at<=at||content(old,at)!==value){throw fail('BOOKING_MESSAGE_CONFLICT')}
     return {id:old.id,created:false};
    }
    const status=JSON.parse(current.body).status;
    if(input.direction==='sent'?status!=='dispatching':!['awaiting_reply','delivery_unknown','confirmed','declined','needs_action'].includes(status)){throw fail('BOOKING_MESSAGE_REQUEST_NOT_READY')}
    const trip=db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,current.trip_id);
    const record=JSON.parse(trip.body);
    if(isNativeReferenceTrip(record)){throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER')}
    if(isNativeUnifiedTrip(record)){throw fail('UNIFIED_TRIP_REQUIRES_NATIVE_READER')}
    const expiresAt=retention(record.trip,at),id=randomUUID();
    const row={owner_id:ownerId,id,request_id:input.requestId,direction:input.direction,created_at:at,expires_at:expiresAt};
    const n=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_messages WHERE owner_id=? AND expires_at>?').get(ownerId,at).n;
    if(n>=1000){throw fail('BOOKING_MESSAGE_CAPACITY')}
    const envelope=cipher().encrypt(value,context(row));
    insert.run(ownerId,id,input.requestId,input.messageKey,input.direction,at,expiresAt,JSON.stringify(envelope));
    return {id,created:true};
   });
  },
  readBookingRequestMessages(tripId,requestId){
   ownedRequest(requestId,tripId);
   const at=now();
   return {requestId,items:byRequest.all(ownerId,requestId,at).map(row=>view(row,at))};
  },
  hasBookingReplyMessage(requestId){
   ownedRequest(requestId);
   return !!db.prepare("SELECT 1 FROM owned_booking_messages WHERE owner_id=? AND request_id=? AND direction='received' AND expires_at>? LIMIT 1").get(ownerId,requestId,now());
  },
  bookingMessageIdsForExport:()=>db.prepare('SELECT id FROM owned_booking_messages WHERE owner_id=? AND expires_at>? ORDER BY created_at,id').all(ownerId,now()).map(row=>row.id),
  readExportBookingMessages(ids,at){
   if(!Array.isArray(ids)||ids.length>1000||!ids.every(identifier)||!time(at)){throw fail('BOOKING_MESSAGE_EXPORT_INVALID',500)}
   return ids.map(id=>read.get(ownerId,id)).filter(row=>row&&row.expires_at>at).map(row=>({requestId:row.request_id,...view(row,at)}));
  }
 });
}
