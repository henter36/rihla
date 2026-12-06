// Internal synthetic ingress. Only an authenticated receiving adapter may
// supply its validated envelope and immutable delivery ID. No public route,
// live provider, sender verification or MIME parser is installed here.
import {createHmac,randomUUID} from 'node:crypto';
import {resolveBookingMailRecipient} from './booking-mail-aliases.mjs';
import {extractStructuredBookingMail} from './booking-mail-extraction.mjs';
import {bookingTripSuggestion} from './booking-trip-suggestion.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const bounded=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const channel=x=>['forward','gmail','outlook'].includes(x);
const hash=(key,scope,value)=>createHmac('sha256',key).update(JSON.stringify([scope,value])).digest('hex');
const DAY=86400000;
export function initializeBookingInbox(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_mail_deliveries(
 owner_id TEXT NOT NULL, delivery_key TEXT NOT NULL, received_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,delivery_key));
 CREATE TABLE IF NOT EXISTS owned_booking_inbox(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,trip_id TEXT,received_at INTEGER NOT NULL,
 dedup_key TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,id),UNIQUE(owner_id,dedup_key),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS owned_booking_inbox_received ON owned_booking_inbox(owner_id,received_at);
 CREATE INDEX IF NOT EXISTS owned_booking_delivery_received ON owned_booking_mail_deliveries(owner_id,received_at);`);
}
export function bookingInboxAccess(db,ownerId,{clock=Date.now}={}){
 return Object.freeze({
  listBookingInboxItems(){
   const rows=db.prepare('SELECT trip_id,body FROM owned_booking_inbox WHERE owner_id=? ORDER BY received_at DESC,id LIMIT 500').all(ownerId);
   if(!rows.length){return []}
   const items=rows.map(row=>({tripId:row.trip_id,item:JSON.parse(row.body)}));
   const windows=db.prepare("SELECT json_extract(body,'$.trip.days[0].date') AS startDate,json_extract(body,'$.trip.days[#-1].date') AS endDate FROM owned_trips WHERE owner_id=?").all(ownerId);
   return items.map(({tripId,item})=>({...item,tripSuggestion:bookingTripSuggestion(item,{tripId,windows,items,now:clock()})}));
  }
 });
}
function validatedEnvelope(envelope){
 if(!envelope||!channel(envelope.channel)||!bounded(envelope.deliveryId,256)||!bounded(envelope.recipient,254)||typeof envelope.html!=='string'||Buffer.byteLength(envelope.html)>256*1024){throw fail('BOOKING_MAIL_ENVELOPE_INVALID',400)}
 return envelope;
}
function preview(candidate,receivedAt,id){
 const extracted=candidate?.extracted??null,state=candidate?.reservationState??'unknown';
 const label={reported_confirmed:'تأكيد مذكور في الرسالة',reported_cancelled:'إلغاء مذكور في الرسالة',reported_pending:'حجز قيد الانتظار',unknown:'حالة غير متحققة'}[state];
 return {id,receivedAt:new Date(receivedAt).toISOString(),kind:extracted?.kind??'other',summary:extracted?label+' — '+extracted.title:'تعذر استخراج الحجز؛ يحتاج مراجعة',status:extracted?'pending_link':'unparsed',sourceRef:'mail:'+id,suggestedMatch:null,extracted,tripSuggestion:null,reportedState:state};
}
function dedup(key,ownerId,tripId,envelope,candidate,deliveryKey,index){
 // Same reservation reference and exact extracted facts/state can match
 // across channels. With no reference or trusted issuer identity, only
 // suppress a replay of the same delivery; never guess booking equality.
 if(!candidate?.reference||!bounded(envelope.issuerKey,200)){
  return hash(key,'booking-delivery-item-v1',[deliveryKey,index]);
 }
 return hash(key,'booking-facts-v1',[ownerId,tripId,envelope.issuerKey,candidate.reference,candidate.extracted,candidate.reservationState]);
}
function checkCapacity(db,ownerId,at){
 const recent=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_mail_deliveries WHERE owner_id=? AND received_at>?').get(ownerId,at-DAY).n;
 if(recent>=100){throw fail('BOOKING_MAIL_RATE_LIMIT',429)}
 const total=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_mail_deliveries WHERE owner_id=?').get(ownerId).n;
 if(total>=10000){throw fail('BOOKING_MAIL_LEDGER_CAPACITY',409)}
 const count=db.prepare('SELECT COUNT(*) AS n FROM owned_booking_inbox WHERE owner_id=?').get(ownerId).n;
 return count;
}
export function ingestBookingMail(db,envelope,{domain,key,clock=Date.now}={}){
 const input=validatedEnvelope(envelope),at=clock();
 if(!Buffer.isBuffer(key)||key.length!==32||!time(at)){throw fail('BOOKING_MAIL_CONFIG_INVALID',500)}
 // In this slice all deliveries use a currently valid forwarding alias.
 // OAuth requires a separate authenticated account binding, not a guessed
 // address. The channel is only a trusted synthetic transport label here.
 db.exec('BEGIN IMMEDIATE');
 try{
  const binding=resolveBookingMailRecipient(db,input.recipient,domain);
  if(!binding){throw fail('BOOKING_MAIL_RECIPIENT_UNKNOWN',404)}
  const {ownerId,tripId}=binding;
  const deliveryKey=hash(key,'booking-delivery-v1',[ownerId,input.channel,input.deliveryId]);
  if(db.prepare('SELECT 1 FROM owned_booking_mail_deliveries WHERE owner_id=? AND delivery_key=?').get(ownerId,deliveryKey)){
   db.exec('COMMIT');return {added:0,duplicate:true};
  }
  const count=checkCapacity(db,ownerId,at);
  const extracted=extractStructuredBookingMail(input.html);
  const candidates=extracted.length?extracted:[null];
  if(candidates.length>20){throw fail('BOOKING_MAIL_TOO_MANY_RESERVATIONS',400)}
  const existing=db.prepare('SELECT 1 FROM owned_booking_inbox WHERE owner_id=? AND dedup_key=?');
  const insert=db.prepare('INSERT INTO owned_booking_inbox VALUES(?,?,?,?,?,?)');
  let added=0;
  for(const [index,candidate] of candidates.entries()){
   const fingerprint=dedup(key,ownerId,tripId,input,candidate,deliveryKey,index);
   if(existing.get(ownerId,fingerprint)){continue}
   if(count+added>=500){throw fail('BOOKING_MAIL_INBOX_CAPACITY',409)}
   const id=randomUUID(),item=preview(candidate,at,id);
   insert.run(ownerId,id,tripId,at,fingerprint,JSON.stringify(item));added++;
  }
  db.prepare('INSERT INTO owned_booking_mail_deliveries VALUES(?,?,?)').run(ownerId,deliveryKey,at);
  db.exec('COMMIT');return {added,duplicate:added===0};
 }catch(e){db.exec('ROLLBACK');throw e}
}
