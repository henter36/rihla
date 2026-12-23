import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initializeWishlists,wishlistAccess} from '../server/wishlist.mjs';
import {initializeWishlistSources,wishlistSourceAccess} from '../server/wishlist-source-store.mjs';
import {initializeWishlistEvidence,wishlistCandidate,wishlistEvidenceAccess} from '../server/wishlist-evidence.mjs';
import {validateSavedLabel,PLACE_LABEL_UNAVAILABLE} from '../server/wishlist-saved-label.mjs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const now=Date.parse('2027-01-01T08:00:00Z'),at=new Date(now).toISOString();
const name={value:'متحف تجريبي',source:'model_research',sourceRef:'https://example.test/museum',attribution:null,retrievedAt:at};
const address={value:'شارع تجريبي 12',source:'open_data',sourceRef:null,attribution:{name:'Open Places',url:'https://example.test/open'},retrievedAt:at};
const valid=(schema,value)=>assert.deepEqual(validateAgainst(schema,value),[],schema);
function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,UNIQUE(owner_id,id)); INSERT INTO owned_trips VALUES('a','A'),('b','B');");
 initializeWishlists(db,true);initializeWishlistSources(db);initializeWishlistEvidence(db,true);
 const clock=()=>now;
 const access=(owner='A')=>wishlistAccess(db,owner,{owned:true,clock,retainSelection:()=>true});
 function select(savedLabel,{placeId='place_1',baseRevision=0,itemId}={}){
  const [ref]=wishlistSourceAccess(db,'A',{clock}).stageSearchResults('a',[{placeId,savedLabel,expiresAt:now+1000}]);
  return access().selectWishlistSource('a',{baseRevision,resultId:ref.resultId,...(itemId?{itemId}:{})});
 }
 const labels=()=>db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_saved_labels').get().n;
 return {db,access,select,labels};
}

test('each field keeps its own source; a field that needs attribution is neutral in the older read',t=>{
 const {db,access,select}=fixture(t),list=select({name,address});
 const [item]=list.items;
 assert.deepEqual([item.title,item.place],[name.value,PLACE_LABEL_UNAVAILABLE]);
 valid('Wishlist',list);
 assert.deepEqual(access().readWishlist('a'),list);
 const view=access().readWishlistWithPlaces('a');
 valid('WishlistWithPlacesProposed',view);
 assert.deepEqual(view.items[0].savedLabel,{name,address});
 assert.deepEqual(view.items[0].placeRef,{provider:'google_places',placeId:'place_1'});
 assert.equal(view.items[0].detailsStatus,'unavailable');
 // The list row itself holds no name or address, so removing a label leaves no copy.
 const {body}=db.prepare('SELECT body FROM owned_wishlists').get();
 assert.ok(!body.includes(name.value)&&!body.includes(address.value));
});
test('a place is chosen by its ID alone; two unlabeled places are not duplicates of each other',t=>{
 const {access,select,labels}=fixture(t);
 select(null);
 const list=select({name:null,address:null},{placeId:'place_2',baseRevision:1});
 assert.equal(list.items.length,2);
 assert.ok(list.items.every(item=>item.title===PLACE_LABEL_UNAVAILABLE&&item.place===PLACE_LABEL_UNAVAILABLE));
 assert.equal(labels(),0);
 const view=access().readWishlistWithPlaces('a');
 valid('WishlistWithPlacesProposed',view);
 assert.ok(view.items.every(item=>item.savedLabel===null));
 assert.throws(()=>select(null,{baseRevision:2}),{code:'WISHLIST_DUPLICATE'});
});
test('Google text, a missing source or attribution, and unsafe links are never a saved label',()=>{
 for(const field of [{...name,source:'google_places'},{...name,source:'traveler'},{...name,value:'  '},{...name,value:'x'.repeat(201)},
  {...name,sourceRef:'http://example.test'},{...name,sourceRef:'https://user@example.test'},{...name,retrievedAt:'2027-02-30T08:00:00.000Z'},
  {...name,attribution:{name:'x',url:'data:text/html,x'}},{...name,attribution:{name:' ',url:null}},{...name,location:{lat:1,lng:2}},'Museum']){
  assert.throws(()=>validateSavedLabel({name:field,address:null}),{code:'WISHLIST_LABEL_INVALID'});
 }
 const {attribution,...unattributed}=name;
 assert.equal(attribution,null);
 assert.throws(()=>validateSavedLabel({name:unattributed,address:null}),{code:'WISHLIST_LABEL_INVALID'});
 assert.throws(()=>validateSavedLabel({name}),{code:'WISHLIST_LABEL_INVALID'});
 assert.equal(validateSavedLabel({name:null,address:null}),null);
});
test('withdrawn rights remove one field, keep the wish and bump the list revision; removal drops the label',t=>{
 const {access,select,labels}=fixture(t),a=access(),[{id}]=select({name,address}).items;
 assert.throws(()=>a.revokeWishlistLabelField('a',{baseRevision:0,itemId:id,field:'name'}),{code:'WISHLIST_REVISION_CONFLICT'});
 assert.throws(()=>access('B').revokeWishlistLabelField('a',{baseRevision:1,itemId:id,field:'name'}),{status:404});
 assert.equal(a.revokeWishlistLabelField('a',{baseRevision:1,itemId:id,field:'name'}).revision,2);
 const view=a.readWishlistWithPlaces('a');
 assert.deepEqual(view.items[0].savedLabel,{name:null,address});
 assert.throws(()=>a.revokeWishlistLabelField('a',{baseRevision:2,itemId:id,field:'name'}),{code:'WISHLIST_LABEL_NOT_FOUND'});
 a.revokeWishlistLabelField('a',{baseRevision:2,itemId:id,field:'address'});
 assert.equal(labels(),0);
 assert.equal(a.readWishlist('a').items.length,1);
 const next=select({name,address},{placeId:'place_2',baseRevision:3}).items[1];
 a.removeWishlistItem('a',next.id,4);
 assert.equal(labels(),0);
});
test('a failed selection rolls back its label, and deleting the trip removes it',t=>{
 const {db,select,labels}=fixture(t);
 db.exec("CREATE TRIGGER stop_list BEFORE INSERT ON owned_wishlists BEGIN SELECT RAISE(ABORT,'injected failure'); END");
 assert.throws(()=>select({name,address}),/injected failure/);
 assert.equal(labels(),0);
 db.exec('DROP TRIGGER stop_list');
 select({name,address});
 assert.equal(labels(),1);
 db.exec("DELETE FROM owned_trips WHERE id='a'");
 assert.equal(labels(),0);
});
test('matching an old text wish replaces its text, and a text wish still needs a place',t=>{
 const {access,select}=fixture(t),a=access();
 const old=a.addWishlistItem('a',{baseRevision:0,item:{title:'سوق قديم',place:'مدريد',duration:60,note:'صباحًا'}}).items[0];
 a.addWishlistItem('a',{baseRevision:1,item:{title:'حديقة',place:'مدريد'}});
 select({name,address:null},{baseRevision:2,itemId:old.id});
 const view=a.readWishlistWithPlaces('a');
 valid('WishlistWithPlacesProposed',view);
 const [place,text]=view.items;
 assert.deepEqual([place.id,place.kind,place.duration,place.note],[old.id,'place',60,'صباحًا']);
 assert.ok(!JSON.stringify(view).includes('سوق قديم'));
 assert.deepEqual([text.kind,text.needsPlace,text.title],['text',true,'حديقة']);
 assert.throws(()=>a.addWishlistItem('a',{baseRevision:3,item:{title:'حديقة',place:'مدريد'}}),{code:'WISHLIST_DUPLICATE'});
});
test('the neutral text never reaches the hours search or a schedule candidate',async t=>{
 const {db,access,select}=fixture(t),evidence=wishlistEvidenceAccess(db,'A',{owned:true});
 const trip={id:'a',revision:1,days:[{id:'d',date:'2027-01-02',zone:'Europe/Madrid'}]};
 let calls=0;
 const refresh=()=>{calls++;throw new Error('must not run')};
 select(null);
 select({name,address},{placeId:'place_2',baseRevision:1});
 const wishlist=access().readWishlist('a');
 for(const item of wishlist.items){
  const found=await wishlistCandidate({trip,wishlist,evidence,now,tripLocationConsent:true,refresh,input:{baseRevision:1,wishlistRevision:2,wishlistItemId:item.id}});
  assert.deepEqual([found.status,found.candidate],['refresh_failed',null]);
 }
 assert.equal(calls,0);
});
