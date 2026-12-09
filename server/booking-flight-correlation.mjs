// #383: owner-scoped hints across arrival changes and forwarding scopes.
// A reservation reference may cover several passengers or flights. These
// hints do not establish equality, change associations or block approval.
import {createHmac} from 'node:crypto';
const airport=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const bounded=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function flightCorrelationKey(key,{ownerId,issuerKey,reference,extracted}){
 if(!Buffer.isBuffer(key)||key.length!==32||!bounded(ownerId,128)||!bounded(issuerKey,200)||!bounded(reference,120))return null;
 if(extracted?.kind!=='flight'||extracted.method!=='structured_markup'||!airport(extracted.from)||!airport(extracted.to))return null;
 return createHmac('sha256',key).update(JSON.stringify(['flight-correlation-v1',ownerId,issuerKey,reference,extracted.from,extracted.to])).digest('hex');
}
export function initializeFlightCorrelation(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_flight_correlations(
 owner_id TEXT NOT NULL,booking_item_id TEXT NOT NULL,correlation_key TEXT NOT NULL,
 PRIMARY KEY(owner_id,booking_item_id),
 FOREIGN KEY(owner_id,booking_item_id) REFERENCES owned_booking_inbox(owner_id,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS booking_flight_correlation_lookup ON owned_booking_flight_correlations(owner_id,correlation_key);`);
}
// Called only during a trusted inbox write. Never reconstruct a reference
// from a title, infer it from a different owner, or overwrite a known key.
export function rememberFlightCorrelation(db,ownerId,itemId,correlationKey){
 if(!hex(correlationKey))return;
 const row=db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND id=?').get(ownerId,itemId);
 if(!row||JSON.parse(row.body).extracted?.kind!=='flight')return;
 db.prepare('INSERT OR IGNORE INTO owned_booking_flight_correlations(owner_id,booking_item_id,correlation_key) VALUES(?,?,?)').run(ownerId,itemId,correlationKey);
}
export function hasFlightCorrelation(db,ownerId,correlationKey){
 return hex(correlationKey)&&Boolean(db.prepare('SELECT 1 FROM owned_booking_flight_correlations WHERE owner_id=? AND correlation_key=? LIMIT 1').get(ownerId,correlationKey));
}
export function flightCorrelationAccess(db,ownerId){
 return Object.freeze({
  listPossibleFlightMatches(itemId){
   if(!bounded(itemId,128)||!db.prepare('SELECT 1 FROM owned_booking_inbox WHERE owner_id=? AND id=?').get(ownerId,itemId)){
    throw Object.assign(new Error('BOOKING_REVIEW_NOT_FOUND'),{status:404,code:'BOOKING_REVIEW_NOT_FOUND'});
   }
   const rows=db.prepare(`SELECT i.body FROM owned_booking_flight_correlations c
    JOIN owned_booking_flight_correlations peers ON peers.owner_id=c.owner_id AND peers.correlation_key=c.correlation_key
    JOIN owned_booking_inbox i ON i.owner_id=peers.owner_id AND i.id=peers.booking_item_id
    WHERE c.owner_id=? AND c.booking_item_id=? AND peers.booking_item_id<>c.booking_item_id
    ORDER BY i.received_at DESC,i.id`).all(ownerId,itemId);
   return rows.map(row=>JSON.parse(row.body));
  }
 });
}
