// #605: internal staging of search identities. Never call this from client
// input. The trusted search adapter must establish retention rights and expiry
// before staging. No search query, raw provider response or opening-hours proof
// is stored. A reference identifies a result, not an approval or a booking.
import {randomUUID} from 'node:crypto';
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const opaque=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const validTime=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validPoint=p=>p===null||exact(p,['latitude','longitude'])&&Number.isFinite(p.latitude)&&Math.abs(p.latitude)<=90&&Number.isFinite(p.longitude)&&Math.abs(p.longitude)<=180;
const missing=()=>fail('WISHLIST_SOURCE_NOT_FOUND',404);

function retainedResult(raw,now){
 if(!exact(raw,['placeId','name','address','point','retention','expiresAt'])||raw.retention!=='allowed'||!opaque(raw.placeId)||!text(raw.name,200)||!text(raw.address,300)||!validPoint(raw.point)||!validTime(raw.expiresAt)||raw.expiresAt<=now){
  throw fail('WISHLIST_SOURCE_INVALID',400);
 }
 const {placeId,name,address,point,expiresAt}=raw;
 return {placeId,name:name.trim(),address:address.trim(),point,expiresAt};
}

export function initializeWishlistSources(db){
 if(db.prepare('PRAGMA foreign_keys').get().foreign_keys!==1)throw fail('WISHLIST_SOURCE_FOREIGN_KEYS_REQUIRED',500);
 db.exec(`CREATE TABLE IF NOT EXISTS owned_wishlist_sources(
  owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,result_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,body TEXT NOT NULL,
  PRIMARY KEY(owner_id,trip_id,result_id),
  FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);
  CREATE INDEX IF NOT EXISTS owned_wishlist_sources_expiry ON owned_wishlist_sources(expires_at);`);
}

// The adapter takes the authenticated owner from the server, never the request
// body. The store must only be exposed through that server-side boundary.
export function wishlistSourceAccess(db,ownerId,{clock=Date.now}={}){
 if(!text(ownerId,256))throw missing();
 const trip=db.prepare('SELECT 1 FROM owned_trips WHERE owner_id=? AND id=?');
 const insert=db.prepare('INSERT INTO owned_wishlist_sources(owner_id,trip_id,result_id,expires_at,body) VALUES(?,?,?,?,?)');
 const select=db.prepare('SELECT expires_at,body FROM owned_wishlist_sources WHERE owner_id=? AND trip_id=? AND result_id=? AND expires_at>?');
 const removeExpired=db.prepare('DELETE FROM owned_wishlist_sources WHERE owner_id=? AND expires_at<=?');
 function now(){
  const at=clock();
  if(!validTime(at))throw fail('WISHLIST_SOURCE_CLOCK_INVALID',500);
  return at;
 }
 function requireTrip(tripId){
  if(!text(tripId,256)||!trip.get(ownerId,tripId))throw missing();
 }
 return Object.freeze({
  // All results in a returned batch receive a server-generated reference in a
  // single transaction. Nothing is staged if even one supplied record is invalid.
  stageSearchResults(tripId,results){
   db.exec('BEGIN IMMEDIATE');
   try{
    requireTrip(tripId);
    const at=now();
    if(!Array.isArray(results))throw fail('WISHLIST_SOURCE_INVALID',400);
    const records=Array.from(results,raw=>retainedResult(raw,at));
    removeExpired.run(ownerId,at);
    const refs=records.map(({expiresAt,...body})=>{
     const resultId=randomUUID();
     insert.run(ownerId,tripId,resultId,expiresAt,JSON.stringify(body));
     return {resultId,...body};
    });
    db.exec('COMMIT');
    return refs;
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  getSearchResult(tripId,resultId){
   requireTrip(tripId);
   if(!opaque(resultId))throw missing();
   const row=select.get(ownerId,tripId,resultId,now());
   if(!row)throw missing();
   return {resultId,...JSON.parse(row.body),expiresAt:row.expires_at};
  },
  purgeExpired(){
   return Number(removeExpired.run(ownerId,now()).changes);
  }
 });
}

// For the future host cleanup job; no endpoint or scheduling is registered here.
export function purgeExpiredWishlistSources(db,at){
 if(!validTime(at))throw fail('WISHLIST_SOURCE_CLOCK_INVALID',500);
 return Number(db.prepare('DELETE FROM owned_wishlist_sources WHERE expires_at<=?').run(at).changes);
}
