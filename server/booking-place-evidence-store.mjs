// #401: durable owner-scoped original venue evidence, not provider cache.
// Internal staging only. No ingress or public route calls these methods yet.
import {createHash} from 'node:crypto';
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const id=x=>typeof x==='string'&&x.length>0&&x.length<=256&&!/[\x00-\x1f\x7f]/.test(x);
const field=(x,n)=>x===null||typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,names)=>obj(x)&&Object.keys(x).length===names.length&&names.every(k=>Object.hasOwn(x,k));
const roles=['lodging','activity','departure_airport','arrival_airport'];
const sources=['reservation_markup','published_source','traveler_entered'];
const addressKeys=['streetAddress','postalCode','city','region','country'];
const addressLimits={streetAddress:300,postalCode:40,city:120,region:120,country:120};
function address(x){
 if(x===null)return true;
 return keys(x,addressKeys)&&addressKeys.every(k=>field(x[k],addressLimits[k]));
}
function point(x){
 return x===null||keys(x,['latitude','longitude'])&&Number.isFinite(x.latitude)&&Math.abs(x.latitude)<=90&&Number.isFinite(x.longitude)&&Math.abs(x.longitude)<=180;
}
function validateEvidence(e){
 if(!keys(e,['role','name','iataCode','address','point','source','sourceRef','retention','reviewRequired']))return false;
 return roles.includes(e.role)&&field(e.name,200)&&(e.iataCode===null||typeof e.iataCode==='string'&&/^[A-Z]{3}$/.test(e.iataCode))&&address(e.address)&&point(e.point)&&sources.includes(e.source)&&id(e.sourceRef)&&e.retention==='allowed'&&e.reviewRequired===true;
}
// Trusted synchronous ingress only, within the transaction that inserts
// the booking. Reuse the same shape validator as manual staging.
export function insertReceivedBookingPlaceEvidence(db,ownerId,item,evidence){
 if(!Array.isArray(evidence)||!evidence.length||!evidence.every(e=>validateEvidence(e)&&e.sourceRef===item.sourceRef))throw fail('BOOKING_PLACE_EVIDENCE_INVALID',400);
 if(new Set(evidence.map(e=>e.role)).size!==evidence.length)throw fail('BOOKING_PLACE_EVIDENCE_AMBIGUOUS',409);
 const row=db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND id=?').get(ownerId,item.id);
 if(!row||row.body!==JSON.stringify(item)||item.status!=='pending_link')throw fail('BOOKING_PLACE_EVIDENCE_STALE',409);
 db.prepare('INSERT INTO owned_booking_place_evidence(owner_id,booking_item_id,body) VALUES(?,?,?)').run(ownerId,item.id,JSON.stringify(evidence));
}
const token=body=>createHash('sha256').update(body).digest('hex');
export function initializeBookingPlaceEvidence(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_booking_place_evidence(
 owner_id TEXT NOT NULL,booking_item_id TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,booking_item_id),
 FOREIGN KEY(owner_id,booking_item_id) REFERENCES owned_booking_inbox(owner_id,id) ON DELETE CASCADE);`);
}
export function bookingPlaceEvidenceAccess(db,ownerId){
 const read=db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND id=?');
 const stored=db.prepare('SELECT body FROM owned_booking_place_evidence WHERE owner_id=? AND booking_item_id=?');
 const insert=db.prepare('INSERT INTO owned_booking_place_evidence(owner_id,booking_item_id,body) VALUES(?,?,?)');
 const all=db.prepare('SELECT booking_item_id,body FROM owned_booking_place_evidence WHERE owner_id=? ORDER BY booking_item_id');
 return Object.freeze({
  readBookingPlaceEvidence(itemId){
   if(!id(itemId)||!read.get(ownerId,itemId))throw fail('BOOKING_PLACE_NOT_FOUND',404);
   const row=stored.get(ownerId,itemId);
   return row?JSON.parse(row.body):[];
  },
  // A trusted ingest/rights adapter must establish allowed retention.
  // Append once only, so a later evidence update cannot silently overwrite
  // facts that a traveler might already have reviewed.
  stageBookingPlaceEvidence(itemId,reviewToken,evidence){
   if(!id(itemId)||typeof reviewToken!=='string'||!/^[a-f0-9]{64}$/.test(reviewToken)||!Array.isArray(evidence)||!evidence.length||!evidence.every(e=>validateEvidence(e)))throw fail('BOOKING_PLACE_EVIDENCE_INVALID',400);
   if(new Set(evidence.map(e=>e.role)).size!==evidence.length)throw fail('BOOKING_PLACE_EVIDENCE_AMBIGUOUS',409);
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=read.get(ownerId,itemId);
    if(!row)throw fail('BOOKING_PLACE_NOT_FOUND',404);
    if(token(row.body)!==reviewToken||JSON.parse(row.body).status!=='pending_link'||stored.get(ownerId,itemId))throw fail('BOOKING_PLACE_EVIDENCE_STALE',409);
    insert.run(ownerId,itemId,JSON.stringify(evidence));
    db.exec('COMMIT');return structuredClone(evidence);
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  listBookingPlaceEvidence(){
   return all.all(ownerId).map(r=>({bookingItemId:r.booking_item_id,evidence:JSON.parse(r.body)}));
  }
 });
}
