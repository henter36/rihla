// #605: an internal source selection, not an HTTP contract. The place ID is
// separate from candidateId: the legacy public item accepts a client candidate
// reference, which must never be treated as server-verified place identity.
import {wishlistSourceAccess} from './wishlist-source-store.mjs';
import {wishlistEvidenceAccess} from './wishlist-evidence.mjs';
import {initializeWishlistSavedLabels,legacyLabel,liveOwnerClause,PLACE_LABEL_UNAVAILABLE} from './wishlist-saved-label.mjs';

const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const id=x=>typeof x==='string'&&x.trim().length>0&&x.length<=256&&!/[\x00-\x1f\x7f]/.test(x);

export function initializeWishlistPlaceIdentities(db){
 db.exec(`CREATE TABLE IF NOT EXISTS owned_wishlist_place_identities(
 owner_id TEXT NOT NULL,trip_id TEXT NOT NULL,item_id TEXT NOT NULL,place_id TEXT NOT NULL,
 PRIMARY KEY(owner_id,trip_id,item_id),UNIQUE(owner_id,trip_id,place_id),
 FOREIGN KEY(owner_id,trip_id) REFERENCES owned_trips(owner_id,id) ON DELETE CASCADE);`);
 initializeWishlistSavedLabels(db);
}

// Before #728 a matched wish kept the provider's name and address in its list
// row with no source. Rows tied to a place ID lose that text and nothing else;
// the revision moves because the visible list changed. A traveler's own text wish
// has no place ID and is never touched. Safe to run on every start.
export function clearLegacyPlaceText(db){
 const outdated=db.prepare(`SELECT owner_id,trip_id,revision,body FROM owned_wishlists WHERE EXISTS(
  SELECT 1 FROM json_each(owned_wishlists.body) item JOIN owned_wishlist_place_identities p
  ON p.owner_id=owned_wishlists.owner_id AND p.trip_id=owned_wishlists.trip_id AND p.item_id=json_extract(item.value,'$.id')
  WHERE json_extract(item.value,'$.title')<>? OR json_extract(item.value,'$.place')<>?)${liveOwnerClause(db,'owned_wishlists')}`);
 const rows=outdated.all(PLACE_LABEL_UNAVAILABLE,PLACE_LABEL_UNAVAILABLE);
 const update=db.prepare('UPDATE owned_wishlists SET revision=revision+1,body=? WHERE owner_id=? AND trip_id=? AND revision=?');
 for(const row of rows){
  const identities=wishlistPlaceIdentities(db,row.owner_id);
  const items=JSON.parse(row.body).map(item=>identities.read(row.trip_id,item.id)?
   {...item,title:PLACE_LABEL_UNAVAILABLE,place:PLACE_LABEL_UNAVAILABLE}:item);
  // Another connection may have changed the list; it is then handled next start,
  // and reads never show the stored text of a matched wish in the meantime.
  update.run(JSON.stringify(items),row.owner_id,row.trip_id,row.revision);
 }
}

export function wishlistPlaceIdentities(db,ownerId){
 const read=db.prepare('SELECT place_id FROM owned_wishlist_place_identities WHERE owner_id=? AND trip_id=? AND item_id=?');
 const duplicate=db.prepare('SELECT 1 FROM owned_wishlist_place_identities WHERE owner_id=? AND trip_id=? AND place_id=?');
 const insert=db.prepare('INSERT INTO owned_wishlist_place_identities(owner_id,trip_id,item_id,place_id) VALUES(?,?,?,?)');
 const remove=db.prepare('DELETE FROM owned_wishlist_place_identities WHERE owner_id=? AND trip_id=? AND item_id=?');
 return {
  read:(tripId,itemId)=>read.get(ownerId,tripId,itemId)?.place_id??null,
  contains:(tripId,placeId)=>Boolean(duplicate.get(ownerId,tripId,placeId)),
  insert:(tripId,itemId,placeId)=>insert.run(ownerId,tripId,itemId,placeId),
  remove:(tripId,itemId)=>remove.run(ownerId,tripId,itemId),
 };
}

export function validateSourceSelection(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!id(input.resultId)||
    !Object.hasOwn(input,'resultId')||!Object.hasOwn(input,'baseRevision')||Object.keys(input).some(k=>!['baseRevision','resultId','itemId'].includes(k))||
    (Object.hasOwn(input,'itemId')&&!id(input.itemId)))throw fail('WISHLIST_INPUT_INVALID',400);
 return input;
}

function selectionTarget(items,tripId,itemId,identities){
 if(itemId===undefined){
  if(items.length>=100)throw fail('WISHLIST_CAPACITY',409);
  return null;
 }
 const previous=items.find(item=>item.id===itemId);
 if(!previous)throw fail('WISHLIST_ITEM_NOT_FOUND',404);
 if(identities.read(tripId,itemId))throw fail('WISHLIST_ALREADY_MATCHED',409);
 return previous;
}

// Called *inside* the existing wishlist CAS write transaction. No provider
// calls here. The trusted adapter must explicitly allow durable selection:
// permission to stage a short-lived reference is not permission to retain the
// ID as a saved wish. The list row holds no provider text: the attributed label
// is stored apart, and a missing one never blocks the choice (#728).
export function applySourceSelection({db,ownerId,clock,retainSelection,identities,labels,tripId,input,items,textItems,newItem,sameText}){
 const previous=selectionTarget(items,tripId,input.itemId,identities);
 const result=wishlistSourceAccess(db,ownerId,{clock}).getSearchResult(tripId,input.resultId);
 const facts=Object.freeze({placeId:result.placeId,savedLabel:result.savedLabel,expiresAt:result.expiresAt});
 if(retainSelection(facts)!==true)throw fail('WISHLIST_SOURCE_RETENTION_REQUIRED',409);
 const fields={title:PLACE_LABEL_UNAVAILABLE,place:PLACE_LABEL_UNAVAILABLE,candidateId:null,source:'discovery'};
 const shown=legacyLabel(facts.savedLabel);
 if(identities.contains(tripId,facts.placeId)||textItems.some(item=>item.id!==previous?.id&&sameText(item,shown))){
  throw fail('WISHLIST_DUPLICATE',409);
 }
 const selected=previous?{...previous,...fields}:newItem({...fields,duration:null,note:null});
 identities.insert(tripId,selected.id,facts.placeId);
 labels.write(tripId,selected.id,facts.savedLabel);
 if(!previous)return [...items,selected];
 // Evidence of an unmatched text item is not evidence of the chosen place.
 wishlistEvidenceAccess(db,ownerId,{owned:true}).remove(tripId,selected.id);
 return items.map(item=>item.id===selected.id?selected:item);
}
