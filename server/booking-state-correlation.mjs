// Private, owner-scoped evidence for withholding a new-trip suggestion.
// Neither a reference nor identical display facts alone establish a match.
// A match does not cancel a booking, approve a card or mutate an itinerary.
import {createHmac} from 'node:crypto';
const bounded=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
function preciseFacts(extracted){
 if(extracted?.method!=='structured_markup')return false;
 if(extracted.kind==='lodging')return true;
 // The legacy arrival-only facts cannot distinguish different departures.
 return extracted.kind==='flight'&&extracted.flightSegments?.length===1&&
  Boolean(extracted.flightSegments[0].departureAt&&extracted.flightSegments[0].arrivalAt);
}
export function bookingStateCorrelationKey(key,{ownerId,issuerKey,candidate}){
 if(!Buffer.isBuffer(key)||key.length!==32||!bounded(ownerId,128)||!bounded(issuerKey,200)||!bounded(candidate?.reference,120))return null;
 if(!['reported_confirmed','reported_cancelled'].includes(candidate.reservationState)||!preciseFacts(candidate.extracted))return null;
 return createHmac('sha256',key).update(JSON.stringify(['booking-state-correlation-v1',ownerId,issuerKey,candidate.reference,candidate.extracted])).digest('hex');
}
export function initializeBookingStateCorrelation(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_state_correlations(
 owner_id TEXT NOT NULL,booking_item_id TEXT NOT NULL,correlation_key TEXT NOT NULL,
 PRIMARY KEY(owner_id,booking_item_id),
 FOREIGN KEY(owner_id,booking_item_id) REFERENCES owned_booking_inbox(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS booking_state_correlation_lookup ON owned_booking_state_correlations(owner_id,correlation_key);`);
}
// Called in the ingestion transaction; an existing key is never overwritten.
// Old cards receive a key only after exact deduplicated evidence is received.
export function rememberBookingStateCorrelation(db,ownerId,itemId,correlationKey){
 if(hex(correlationKey))db.prepare('INSERT OR IGNORE INTO owned_booking_state_correlations(owner_id,booking_item_id,correlation_key) VALUES(?,?,?)').run(ownerId,itemId,correlationKey);
}
export function matchingBookingCancellation(correlationKey,items){
 return hex(correlationKey)&&items.some(({item,correlationKey:otherKey})=>item?.reportedState==='reported_cancelled'&&otherKey===correlationKey);
}
