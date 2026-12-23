// #605 / contract #728: the name and address kept with a wish. Each field carries
// its own independent source, attribution and retrieval time. Text from a direct
// Google response is never one of these sources: Google stays an ID only.
// Internal storage, not an HTTP route. A trusted adapter supplies the fields.
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const exact=(x,keys)=>object(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const SOURCES=new Set(['model_research','open_data','owned']);
export const isLabelSource=value=>SOURCES.has(value);
const LIMITS={name:200,address:300};
const FIELDS=['name','address'];
// Shown by the older reads for a field that is absent or needs an attribution
// they cannot carry. It is display text, never a place identity or a search query.
export const PLACE_LABEL_UNAVAILABLE='مكان محفوظ';
const invalid=()=>fail('WISHLIST_LABEL_INVALID',400);

export function publicLink(value){
 if(value===null)return true;
 if(typeof value!=='string'||value.length>2000||!/^https:\/\/\S+$/.test(value))return false;
 try{
  const url=new URL(value);
  return !url.username&&!url.password;
 }catch{return false}
}
function instant(value){
 const at=typeof value==='string'?Date.parse(value):NaN;
 return Number.isFinite(at)&&new Date(at).toISOString()===value;
}
// A credit is its name and link together. Two providers may show the same name.
export function readCredit(credit){
 if(!exact(credit,['name','url'])||!text(credit.name,200)||!publicLink(credit.url))throw invalid();
 return {name:credit.name.trim(),url:credit.url};
}
function readField(raw,field){
 if(raw===null)return null;
 if(!exact(raw,['value','source','sourceRef','attribution','retrievedAt'])||!text(raw.value,LIMITS[field])||
    !SOURCES.has(raw.source)||!publicLink(raw.sourceRef)||!instant(raw.retrievedAt))throw invalid();
 return {value:raw.value.trim(),source:raw.source,sourceRef:raw.sourceRef,
  attribution:raw.attribution===null?null:readCredit(raw.attribution),retrievedAt:raw.retrievedAt};
}
// null means that nothing is eligible. It does not block choosing the place.
export function validateSavedLabel(raw){
 if(raw===null)return null;
 if(!exact(raw,FIELDS))throw invalid();
 const label={name:readField(raw.name,'name'),address:readField(raw.address,'address')};
 return label.name||label.address?label:null;
}
// Withdrawn rights follow the source, not the copy of its text. Two records that
// name the same page are one source; without a page, the credit tells them apart.
export const sameLabelSource=(a,b)=>a.source===b.source&&a.sourceRef===b.sourceRef&&
 (a.sourceRef!==null||(a.attribution?.name===b.attribution?.name&&a.attribution?.url===b.attribution?.url));
const plain=field=>field&&field.attribution===null?field.value:PLACE_LABEL_UNAVAILABLE;
export const legacyLabel=label=>({title:plain(label?.name),place:plain(label?.address)});

// The erasure runner blocks writes for a disabled account, whose rows already
// await deletion. An upgrade skips them, so one such account cannot stop the rest.
export function liveOwnerClause(db,table){
 const guarded=db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?").get(`privacy_live_${table}_UPDATE`);
 return guarded?` AND EXISTS(SELECT 1 FROM session_accounts s WHERE s.id=${table}.owner_id AND s.enabled=1)`:'';
}
export function initializeWishlistSavedLabels(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_wishlist_saved_labels(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,item_id TEXT NOT NULL,body TEXT NOT NULL,
 PRIMARY KEY(owner_id,trip_id,item_id),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);`);
}
export function wishlistSavedLabels(db,ownerId){
 const select=db.prepare('SELECT body FROM owned_wishlist_saved_labels WHERE owner_id=? AND trip_id=? AND item_id=?');
 const upsert=db.prepare('INSERT INTO owned_wishlist_saved_labels(owner_id,trip_id,item_id,body) VALUES(?,?,?,?) ON CONFLICT(owner_id,trip_id,item_id) DO UPDATE SET body=excluded.body');
 const drop=db.prepare('DELETE FROM owned_wishlist_saved_labels WHERE owner_id=? AND trip_id=? AND item_id=?');
 function read(tripId,itemId){
  const row=select.get(ownerId,tripId,itemId);
  return row?validateSavedLabel(JSON.parse(row.body)):null;
 }
 const remove=(tripId,itemId)=>{drop.run(ownerId,tripId,itemId)};
 function write(tripId,itemId,raw){
  const label=validateSavedLabel(raw);
  if(label)upsert.run(ownerId,tripId,itemId,JSON.stringify(label));
  else remove(tripId,itemId);
 }
 return {read,write,remove,
  // Withdrawn rights remove the affected field alone, never the wish.
  revoke(tripId,itemId,field){
   const label=read(tripId,itemId);
   if(!FIELDS.includes(field))throw invalid();
   if(!label?.[field])throw fail('WISHLIST_LABEL_NOT_FOUND',404);
   write(tripId,itemId,{...label,[field]:null});
   return label[field];
  }
 };
}
