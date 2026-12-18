// Wishlist revisions are independent of itinerary revisions. The list is
// private to its owner; candidate references are not booking or route evidence.
import {randomUUID} from 'node:crypto';
import {initializeWishlistPlaceIdentities,wishlistPlaceIdentities,validateSourceSelection,applySourceSelection} from './wishlist-place-selection.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const only=(x,keys)=>object(x)&&Object.keys(x).every(k=>keys.includes(k));
const text=(x,max)=>typeof x==='string'&&x.trim().length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;
const sources=['placement','manual','discovery'];
const normalized=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const identity=x=>JSON.stringify([normalized(x.title),normalized(x.place)]);
const schema=(owned)=>owned?{table:'owned_wishlists',trip:'owned_trips',scope:' AND owner_id=?',fk:'FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE'}:{table:'trip_wishlists',trip:'trips',scope:'',fk:'FOREIGN KEY(trip_id) REFERENCES trips(id) ON DELETE CASCADE'};
export function initializeWishlists(db,owned){
 const {table,fk}=schema(owned);
 db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>=1),body TEXT NOT NULL,
 PRIMARY KEY(owner_id,trip_id),${fk});`);
 if(owned)initializeWishlistPlaceIdentities(db);
}
function validateItem(raw){
 if(!only(raw,['title','place','duration','candidateId','note','source'])||!text(raw.title,200)||!text(raw.place,300)){throw fail('WISHLIST_INPUT_INVALID',400)}
 const {duration=null,candidateId=null,note=null,source='manual'}=raw;
 if(duration!==null&&(!Number.isSafeInteger(duration)||duration<1||duration>1440)){throw fail('WISHLIST_INPUT_INVALID',400)}
 if(candidateId!==null&&!text(candidateId,256)||note!==null&&(typeof note!=='string'||note.length>500)||!sources.includes(source)){throw fail('WISHLIST_INPUT_INVALID',400)}
 return {title:raw.title.trim(),place:raw.place.trim(),duration,candidateId,note,source};
}
function nextRevision(value){
 if(!revision(value)){throw fail('WISHLIST_INPUT_INVALID',400)}
 return value+1;
}
export function wishlistRevision(params){
 const values=params.getAll('baseRevision');
 if(values.length!==1||[...params.keys()].some(k=>k!=='baseRevision')||!/^(?:0|[1-9]\d{0,15})$/.test(values[0])){throw fail('WISHLIST_INPUT_INVALID',400)}
 const value=Number(values[0]);
 nextRevision(value);
 return value;
}
export function wishlistAccess(db,ownerId,{owned,clock=Date.now,retainSelection}={}){
 const identities=owned?wishlistPlaceIdentities(db,ownerId):null;
 const {table,trip,scope}=schema(owned);
 const exists=db.prepare('SELECT 1 FROM '+trip+' WHERE id=?'+scope);
 const select=db.prepare('SELECT revision,body FROM '+table+' WHERE owner_id=? AND trip_id=?');
 const insert=db.prepare('INSERT INTO '+table+'(owner_id,trip_id,revision,body) VALUES(?,?,?,?) ON CONFLICT(owner_id,trip_id) DO NOTHING');
 const update=db.prepare('UPDATE '+table+' SET revision=?,body=? WHERE owner_id=? AND trip_id=? AND revision=?');
 function readWishlist(tripId){
  if(!exists.get(...(owned?[tripId,ownerId]:[tripId]))){throw fail('WISHLIST_TRIP_NOT_FOUND',404)}
  const row=select.get(ownerId,tripId);
  if(!row){return {tripId,revision:0,items:[]}}
  const items=JSON.parse(row.body);
  if(!Array.isArray(items)||items.length>100||!Number.isSafeInteger(row.revision)||row.revision<1){throw fail('WISHLIST_RECORD_INVALID',500)}
  return {tripId,revision:row.revision,items};
 }
 function apply(tripId,baseRevision,change){
  const rev=nextRevision(baseRevision);
  const current=readWishlist(tripId);
  if(current.revision!==baseRevision){throw fail('WISHLIST_REVISION_CONFLICT',409)}
  const items=change(current.items);
  const body=JSON.stringify(items);
  const result=baseRevision===0?insert.run(ownerId,tripId,rev,body):update.run(rev,body,ownerId,tripId,baseRevision);
  if(result.changes!==1){throw fail('WISHLIST_REVISION_CONFLICT',409)}
  return {tripId,revision:rev,items};
 }
 function mutate(tripId,baseRevision,change){
  db.exec('BEGIN IMMEDIATE');
  try{
   const out=apply(tripId,baseRevision,change);
   db.exec('COMMIT');
   return out;
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 const dropItem=(tripId,id)=>items=>{
  if(!items.some(x=>x.id===id)){throw fail('WISHLIST_ITEM_NOT_FOUND',404)}
  identities?.remove(tripId,id);
  return items.filter(x=>x.id!==id);
 };
 function newItem(item){
  const at=clock();
  if(!Number.isSafeInteger(at)||at<0||at>8640000000000000){throw fail('WISHLIST_CLOCK_INVALID',500)}
  return {id:randomUUID(),...item,addedAt:new Date(at).toISOString()};
 }
 // This capability is not installed by the current owned store or HTTP router.
 const selectedSource=owned&&typeof retainSelection==='function'?{
  selectWishlistSource(tripId,raw){
   const input=validateSourceSelection(raw);
   return mutate(tripId,input.baseRevision,items=>applySourceSelection({db,ownerId,clock,retainSelection,identities,tripId,input,items,newItem,sameText:(a,b)=>identity(a)===identity(b)}));
  },
  readWishlistPlaceId(tripId,itemId){
   if(!readWishlist(tripId).items.some(item=>item.id===itemId))throw fail('WISHLIST_ITEM_NOT_FOUND',404);
   return identities.read(tripId,itemId);
  },
 }:{};
 return {
  readWishlist,
  ...selectedSource,
  addWishlistItem(tripId,input){
   if(!only(input,['baseRevision','item'])||Object.keys(input).length!==2){throw fail('WISHLIST_INPUT_INVALID',400)}
   const item=validateItem(input.item);
   return mutate(tripId,input.baseRevision,items=>{
    if(items.some(x=>identity(x)===identity(item))){throw fail('WISHLIST_DUPLICATE',409)}
    if(items.length>=100){throw fail('WISHLIST_CAPACITY',409)}
    return [...items,newItem(item)];
   });
  },
  removeWishlistItem(tripId,id,baseRevision){
   if(!text(id,256)){throw fail('WISHLIST_INPUT_INVALID',400)}
   return mutate(tripId,baseRevision,dropItem(tripId,id));
  },
  // #605: same removal inside a transaction the caller already holds (schedule save + receipt).
  removeWishlistItemInTransaction(tripId,id,baseRevision){
   if(!text(id,256)){throw fail('WISHLIST_INPUT_INVALID',400)}
   return apply(tripId,baseRevision,dropItem(tripId,id));
  }
 };
}
