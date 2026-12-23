import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {wishlistAccess} from '../server/wishlist.mjs';
import {wishlistSourceAccess} from '../server/wishlist-source-store.mjs';
import {openFixtureDeletionRunner} from '../server/privacy-delete-runner.mjs';
import {revokeWishlistLabelSource} from '../server/wishlist-label-revocation.mjs';

const start=Date.parse('2027-01-01T08:00:00Z'),at=new Date(start).toISOString();
const PAGE='https://example.test/withdrawn',OTHER='https://example.test/independent';
const field=(value,sourceRef,credit=null,url=null)=>({value,source:'open_data',sourceRef,attribution:credit&&{name:credit,url},retrievedAt:at});
const label=(name,address)=>({name,address});
const trip=id=>({id,revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]});

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-revoke-')),path=join(dir,'live.sqlite'),handles=[];
 const keep=handle=>{handles.push(handle);return handle};
 t.after(()=>{
  for(const handle of handles.toReversed()){handle.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const clock=()=>start,sessions=keep(openSessions(path,{clock}));
 for(const [owner,trips] of [['A',['a1','a2','a3']],['B',['b1']]]){
  sessions.provision(owner);
  const store=keep(openOwnedStore(path,{ownerId:owner,clock}));
  for(const id of trips){store.create(trip(id))}
 }
 const db=keep(new DatabaseSync(path));
 db.exec('PRAGMA foreign_keys=ON');
 const access=owner=>wishlistAccess(db,owner,{owned:true,clock,retainSelection:()=>true});
 const sources=owner=>wishlistSourceAccess(db,owner,{clock});
 function add(owner,tripId,savedLabel,placeId='place_1'){
  const [{resultId}]=sources(owner).stageSearchResults(tripId,[{placeId,savedLabel,expiresAt:start+1000}]);
  access(owner).selectWishlistSource(tripId,{baseRevision:access(owner).readWishlist(tripId).revision,resultId});
  return resultId;
 }
 const saved=(owner,tripId)=>access(owner).readWishlistWithPlaces(tripId);
 const staged=(owner,tripId,ref)=>sources(owner).getSearchResult(tripId,ref).savedLabel;
 const runner=()=>keep(openFixtureDeletionRunner(path,{clock,key:Buffer.alloc(32,5),journalPath:join(dir,'journal.sqlite'),createJournal:true}));
 return {db,access,add,saved,staged,runner};
}

test('a withdrawn page leaves every trip and staged reference of every owner; the rest is untouched',t=>{
 const f=fixture(t),address=field('شارع مستقل',OTHER),gone=label(field('اسم مسحوب',PAGE),address);
 const refs=[['A','a1'],['A','a2'],['B','b1']].map(([owner,id])=>[owner,id,f.add(owner,id,gone)]);
 f.add('A','a1',label(field('اسم ثان',PAGE),null),'place_2');
 const independent=label(field('اسم مستقل',OTHER),null),kept=f.add('A','a3',independent);
 f.access('A').addWishlistItem('a3',{baseRevision:1,item:{title:'اسم مسحوب',place:'نص المسافر',note:'ملاحظتي',duration:45}});
 const before=f.saved('A','a3');
 assert.deepEqual(revokeWishlistLabelSource(f.db,{source:'open_data',sourceRef:PAGE}),{labels:4,lists:3,references:4});
 for(const [owner,id,ref] of refs){
  const [item]=f.saved(owner,id).items;
  assert.deepEqual(item.savedLabel,label(null,address));
  assert.equal(item.placeRef.placeId,'place_1');
  assert.deepEqual(f.staged(owner,id,ref),label(null,address));
 }
 // Two wishes changed in the first list, but the list changed once.
 assert.deepEqual([f.saved('A','a1').revision,f.saved('A','a2').revision,f.saved('B','b1').revision],[3,2,2]);
 assert.equal(f.saved('A','a1').items[1].savedLabel,null);
 assert.deepEqual(f.saved('A','a3'),before);
 assert.deepEqual(f.staged('A','a3',kept),independent);
 const stored=['owned_wishlists','owned_wishlist_saved_labels','owned_wishlist_sources']
  .map(table=>JSON.stringify(f.db.prepare(`SELECT body FROM ${table} WHERE trip_id<>'a3'`).all())).join('');
 assert.ok(!stored.includes('اسم مسحوب')&&!stored.includes('اسم ثان'));
 // Running the job again changes nothing.
 assert.deepEqual(revokeWishlistLabelSource(f.db,{source:'open_data',sourceRef:PAGE}),{labels:0,lists:0,references:0});
 assert.equal(f.saved('A','a1').revision,3);
});
test('a credited provider is withdrawn across its pages, without touching another credit or source kind',t=>{
 const f=fixture(t),mine=field('أول',PAGE,'Places One'),other=field('ثان',OTHER,'Places Two');
 f.add('A','a1',label(mine,field('عنوان',OTHER,'Places One')));
 f.add('A','a2',label(other,null));
 const model={...field('من النموذج',PAGE,'Places One'),source:'model_research'};
 f.add('B','b1',label(model,null));
 assert.deepEqual(revokeWishlistLabelSource(f.db,{source:'open_data',attribution:{name:' Places One ',url:null}}),{labels:1,lists:1,references:1});
 assert.equal(f.saved('A','a1').items[0].savedLabel,null);
 assert.deepEqual(f.saved('A','a2').items[0].savedLabel.name,other);
 assert.deepEqual(f.saved('B','b1').items[0].savedLabel.name,model);
});
test('providers that share a displayed name stay apart; each is withdrawn by its own link across its pages',t=>{
 const f=fixture(t),ONE='https://one.example/credit',TWO='https://two.example/credit',name='Shared Example';
 const one=label(field('أول',PAGE,name,ONE),field('عنوان أول',OTHER,name,ONE)),two=label(field('ثان',PAGE,name,TWO),null);
 const unlinked=label(field('بلا رابط',PAGE,name),null);
 f.add('A','a1',one);
 const keptTwo=f.add('A','a2',two),keptUnlinked=f.add('B','b1',unlinked);
 const before=[f.saved('A','a2'),f.saved('B','b1')];
 // The name alone cannot say which provider is meant, so nothing is written.
 assert.throws(()=>revokeWishlistLabelSource(f.db,{source:'open_data',attributionName:name}),{code:'WISHLIST_LABEL_SOURCE_INVALID'});
 assert.deepEqual(f.saved('A','a1').items[0].savedLabel,one);
 const withdraw=url=>revokeWishlistLabelSource(f.db,{source:'open_data',attribution:{name,url}});
 assert.deepEqual(withdraw(ONE),{labels:1,lists:1,references:1});
 assert.equal(f.saved('A','a1').items[0].savedLabel,null);
 assert.deepEqual([f.saved('A','a2'),f.saved('B','b1')],before);
 assert.deepEqual([f.staged('A','a2',keptTwo),f.staged('B','b1',keptUnlinked)],[two,unlinked]);
 assert.deepEqual(withdraw(null),{labels:1,lists:1,references:1});
 assert.deepEqual(f.saved('A','a2'),before[0]);
});
test('a failure in any table withdraws nothing anywhere',t=>{
 const f=fixture(t),saved=label(field('اسم',PAGE),null),refs={a1:f.add('A','a1',saved),a2:f.add('A','a2',saved)};
 for(const [table,event] of [['owned_wishlist_saved_labels','DELETE'],['owned_wishlists','UPDATE'],['owned_wishlist_sources','UPDATE']]){
  f.db.exec(`CREATE TRIGGER stop_write BEFORE ${event} ON ${table} WHEN OLD.trip_id='a2' BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
  assert.throws(()=>revokeWishlistLabelSource(f.db,{source:'open_data',sourceRef:PAGE}),/injected failure/);
  f.db.exec('DROP TRIGGER stop_write');
  for(const id of ['a1','a2']){
   const list=f.saved('A',id);
   assert.deepEqual([list.revision,list.items[0].savedLabel,f.staged('A',id,refs[id])],[1,saved,saved]);
  }
 }
});
test('an unnamed, mixed or unknown source is refused before any read or write',t=>{
 const f=fixture(t);
 f.add('A','a1',label(field('اسم',null),null));
 for(const raw of [null,undefined,{},{source:'open_data'},{source:'open_data',sourceRef:null},{source:'open_data',sourceRef:''},
  {source:'google_places',sourceRef:PAGE},{source:'open_data',sourceRef:PAGE,attribution:{name:'x',url:null}},
  ...['   ','not-a-valid-source','http://example.test/a','https://user:pass@example.test/a',`https://example.test/${'a'.repeat(2000)}`]
   .map(sourceRef=>({source:'open_data',sourceRef})),
  ...[null,'x',{name:'x'},{name:' ',url:null},{name:'x'.repeat(201),url:null},{name:'a\nb',url:null},{name:'x',url:'not-a-link'},{name:'x',url:null,extra:1}]
   .map(attribution=>({source:'open_data',attribution})),
  {source:'open_data',sourceRef:PAGE,ownerId:'A'}]){
  assert.throws(()=>revokeWishlistLabelSource(f.db,raw),{code:'WISHLIST_LABEL_SOURCE_INVALID'});
 }
 assert.equal(f.saved('A','a1').items[0].savedLabel.name.value,'اسم');
});
test('an account disabled for erasure does not stop the withdrawal for the others',t=>{
 const f=fixture(t),saved=label(field('اسم',PAGE),null);
 f.add('A','a1',saved);
 f.add('B','b1',saved);
 f.runner();
 f.db.exec("UPDATE session_accounts SET enabled=0 WHERE id='A'");
 assert.deepEqual(revokeWishlistLabelSource(f.db,{source:'open_data',sourceRef:PAGE}),{labels:1,lists:1,references:1});
 assert.equal(f.saved('B','b1').items[0].savedLabel,null);
});
