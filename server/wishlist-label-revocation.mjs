// #605: withdraw a source's right everywhere, not from one wish. Maintenance
// for a trusted operator job: no endpoint, schedule or activation is added here,
// and a client request must never reach it. The wish, its place ID, duration and
// note stay; only the text that came from this source is removed.
import {isLabelSource,liveOwnerClause,publicLink,readCredit,validateSavedLabel} from './wishlist-saved-label.mjs';

const fail=(code,status)=>Object.assign(new Error(code),{code,status});
const exact=(x,keys)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const FIELDS=['name','address'];

// Name one page, or one credited provider whatever its pages. The request obeys
// the rules a stored field obeyed, so one that could match nothing is refused
// instead of reporting an empty success. A provider is its credited name and link
// together (url null when the credit had none): a shared name is not an identity.
function matcher(raw){
 const invalid=()=>fail('WISHLIST_LABEL_SOURCE_INVALID',400);
 if(!isLabelSource(raw?.source))throw invalid();
 const {source,sourceRef}=raw;
 if(exact(raw,['source','sourceRef'])&&sourceRef!==null&&publicLink(sourceRef)){
  return field=>field.source===source&&field.sourceRef===sourceRef;
 }
 if(!exact(raw,['source','attribution']))throw invalid();
 let credit;
 try{credit=readCredit(raw.attribution)}catch{throw invalid()}
 return field=>field.source===source&&field.attribution?.name===credit.name&&field.attribution.url===credit.url;
}
// null: nothing here came from the withdrawn source.
function withoutSource(label,matches){
 const hit=FIELDS.filter(key=>label?.[key]&&matches(label[key]));
 return hit.length?{...label,...Object.fromEntries(hit.map(key=>[key,null]))}:null;
}
function revokeLabels(db,matches){
 const update=db.prepare('UPDATE owned_wishlist_saved_labels SET body=? WHERE owner_id=? AND trip_id=? AND item_id=?');
 const drop=db.prepare('DELETE FROM owned_wishlist_saved_labels WHERE owner_id=? AND trip_id=? AND item_id=?');
 const bump=db.prepare('UPDATE owned_wishlists SET revision=revision+1 WHERE owner_id=? AND trip_id=?');
 const live=liveOwnerClause(db,'owned_wishlist_saved_labels');
 const lists=new Map();
 let labels=0;
 for(const row of db.prepare('SELECT owner_id,trip_id,item_id,body FROM owned_wishlist_saved_labels WHERE 1'+live).all()){
  const next=withoutSource(JSON.parse(row.body),matches);
  if(!next)continue;
  const kept=validateSavedLabel(next),key=[row.owner_id,row.trip_id];
  if(kept)update.run(JSON.stringify(kept),...key,row.item_id);
  else drop.run(...key,row.item_id);
  labels++;
  lists.set(JSON.stringify(key),key);
 }
 // One visible change per list, however many of its wishes lost a field.
 for(const key of lists.values())bump.run(...key);
 return {labels,lists:lists.size};
}
function revokeReferences(db,matches){
 const update=db.prepare('UPDATE owned_wishlist_sources SET body=? WHERE owner_id=? AND trip_id=? AND result_id=?');
 const live=liveOwnerClause(db,'owned_wishlist_sources');
 let references=0;
 for(const row of db.prepare('SELECT owner_id,trip_id,result_id,body FROM owned_wishlist_sources WHERE 1'+live).all()){
  const {placeId,savedLabel}=JSON.parse(row.body),next=withoutSource(savedLabel,matches);
  if(!next)continue;
  update.run(JSON.stringify({placeId,savedLabel:validateSavedLabel(next)}),row.owner_id,row.trip_id,row.result_id);
  references++;
 }
 return references;
}
// All or nothing across every live owner. Rows of an account that is already
// disabled for erasure are left to that erasure and are never readable.
export function revokeWishlistLabelSource(db,withdrawn){
 const matches=matcher(withdrawn);
 db.exec('BEGIN IMMEDIATE');
 try{
  const result={...revokeLabels(db,matches),references:revokeReferences(db,matches)};
  db.exec('COMMIT');
  return result;
 }catch(e){db.exec('ROLLBACK');throw e}
}
