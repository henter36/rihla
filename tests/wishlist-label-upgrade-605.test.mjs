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
import {wishlistCandidate,wishlistEvidenceAccess} from '../server/wishlist-evidence.mjs';
import {PLACE_LABEL_UNAVAILABLE} from '../server/wishlist-saved-label.mjs';
import {openFixtureDeletionRunner} from '../server/privacy-delete-runner.mjs';
import {sanitizeFixtureBackup} from '../server/privacy-restore.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';

const start=Date.parse('2027-01-01T08:00:00Z'),at=new Date(start).toISOString();
const field=(value,sourceRef,extra)=>({value,source:'open_data',sourceRef,attribution:null,retrievedAt:at,...extra});
const name=field('متحف تجريبي','https://example.test/a'),address=field('شارع تجريبي 12','https://example.test/a');
const trip=id=>({id,revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]});
const OLD={name:'اسم سابق بلا مصدر',address:'عنوان سابق بلا مصدر'};

function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-label-')),path=join(dir,'live.sqlite'),handles=[];
 const keep=handle=>{handles.push(handle);return handle};
 t.after(()=>{
  for(const handle of handles.toReversed()){handle.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const time={now:start},clock=()=>time.now;
 const sessions=keep(openSessions(path,{clock}));
 const open=(ownerId,file=path)=>keep(openOwnedStore(file,{ownerId,clock}));
 for(const id of ['A','B']){
  sessions.provision(id);
  open(id).create(trip('trip-'+id));
 }
 const db=keep(new DatabaseSync(path));
 db.exec('PRAGMA foreign_keys=ON');
 const access=owner=>wishlistAccess(db,owner,{owned:true,clock,retainSelection:()=>true});
 const sources=owner=>wishlistSourceAccess(db,owner,{clock});
 const stage=(owner,savedLabel,placeId='place_1',expiresAt=start+PRIVACY_GRACE_MS*2)=>
  sources(owner).stageSearchResults('trip-'+owner,[{placeId,savedLabel,expiresAt}])[0].resultId;
 const runner=()=>keep(openFixtureDeletionRunner(path,{clock,key:Buffer.alloc(32,7),journalPath:join(dir,'journal.sqlite'),createJournal:true}));
 return {dir,path,time,clock,keep,open,db,access,sources,stage,runner};
}
// The exact rows that the code before #728 wrote for a matched wish and for a
// staged reference, next to a wish the traveler typed.
function seedOld(f,owner){
 const tripId='trip-'+owner,items=[
  {id:'old',title:OLD.name,place:OLD.address,candidateId:null,source:'discovery',duration:45,note:'صباحًا',addedAt:at},
  {id:'typed',title:OLD.name,place:'مدريد',candidateId:null,source:'manual',duration:null,note:null,addedAt:at}];
 f.db.prepare('INSERT INTO owned_wishlists(owner_id,trip_id,revision,body) VALUES(?,?,1,?)').run(owner,tripId,JSON.stringify(items));
 f.db.prepare('INSERT INTO owned_wishlist_place_identities VALUES(?,?,?,?)').run(owner,tripId,'old','place_1');
 f.db.prepare('INSERT INTO owned_wishlist_sources VALUES(?,?,?,?,?)').run(owner,tripId,'staged_old',start+PRIVACY_GRACE_MS*2,
  JSON.stringify({placeId:'place_2',...OLD,point:{latitude:40.4,longitude:-3.7}}));
 return items;
}

test('a withdrawn field leaves every staged reference to the same place and source, so choosing again cannot restore it',t=>{
 const f=fixture(t),a=f.access('A'),label={name,address};
 const first=f.stage('A',label),second=f.stage('A',label);
 const independent=f.stage('A',{name:field('اسم مستقل','https://example.test/b'),address:null});
 const otherPlace=f.stage('A',label,'place_9'),otherOwner=f.stage('B',label);
 const [{id}]=a.selectWishlistSource('trip-A',{baseRevision:0,resultId:first}).items;
 a.revokeWishlistLabelField('trip-A',{baseRevision:1,itemId:id,field:'name'});
 for(const ref of [first,second]){
  const result=f.sources('A').getSearchResult('trip-A',ref);
  assert.equal(result.placeId,'place_1');
  assert.deepEqual(result.savedLabel,{name:null,address});
 }
 assert.equal(f.sources('A').getSearchResult('trip-A',independent).savedLabel.name.value,'اسم مستقل');
 assert.deepEqual(f.sources('A').getSearchResult('trip-A',otherPlace).savedLabel,label);
 assert.deepEqual(f.sources('B').getSearchResult('trip-B',otherOwner).savedLabel,label);
 a.removeWishlistItem('trip-A',id,2);
 a.selectWishlistSource('trip-A',{baseRevision:3,resultId:first});
 assert.deepEqual(a.readWishlistWithPlaces('trip-A').items[0].savedLabel,{name:null,address});
});
test('without a source page, the credit tells two sources apart',t=>{
 const f=fixture(t),a=f.access('A'),credit=label=>({name:field('متحف',null,{attribution:{name:label,url:null}}),address:null});
 const same=f.stage('A',credit('Places One')),other=f.stage('A',credit('Places Two'));
 const [{id}]=a.selectWishlistSource('trip-A',{baseRevision:0,resultId:same}).items;
 a.revokeWishlistLabelField('trip-A',{baseRevision:1,itemId:id,field:'name'});
 assert.equal(f.sources('A').getSearchResult('trip-A',same).savedLabel,null);
 assert.deepEqual(f.sources('A').getSearchResult('trip-A',other).savedLabel,credit('Places Two'));
});
test('a failed write withdraws nothing from the wish, its label or any staged reference',t=>{
 const f=fixture(t),a=f.access('A'),label={name,address},ref=f.stage('A',label);
 const [{id}]=a.selectWishlistSource('trip-A',{baseRevision:0,resultId:ref}).items;
 for(const table of ['owned_wishlist_sources','owned_wishlists']){
  f.db.exec(`CREATE TRIGGER stop_write BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'injected failure'); END`);
  assert.throws(()=>a.revokeWishlistLabelField('trip-A',{baseRevision:1,itemId:id,field:'name'}),/injected failure/);
  f.db.exec('DROP TRIGGER stop_write');
  const view=a.readWishlistWithPlaces('trip-A');
  assert.deepEqual([view.revision,view.items[0].savedLabel],[1,label]);
  assert.deepEqual(f.sources('A').getSearchResult('trip-A',ref).savedLabel,label);
 }
});
test('upgrading earlier rows drops unsourced text only from matched wishes and staged references',async t=>{
 const f=fixture(t),[old,typed]=seedOld(f,'A');
 // Even before the stored row is cleaned, a read never shows its text.
 assert.equal(f.access('A').readWishlist('trip-A').items[0].title,PLACE_LABEL_UNAVAILABLE);
 const upgraded=f.open('A');
 const list=upgraded.readWishlist('trip-A');
 assert.deepEqual(list,{tripId:'trip-A',revision:2,items:[{...old,title:PLACE_LABEL_UNAVAILABLE,place:PLACE_LABEL_UNAVAILABLE},typed]});
 const stored=()=>f.db.prepare('SELECT body FROM owned_wishlists').get().body+f.db.prepare('SELECT body FROM owned_wishlist_sources').get().body;
 assert.ok(!stored().includes(OLD.address)&&!stored().includes('40.4'));
 const a=f.access('A'),[place,text]=a.readWishlistWithPlaces('trip-A').items;
 assert.deepEqual([place.kind,place.placeRef.placeId,place.savedLabel,place.duration,place.note],['place','place_1',null,45,'صباحًا']);
 assert.deepEqual([text.kind,text.title],['text',typed.title]);
 let calls=0;
 const found=await wishlistCandidate({trip:trip('trip-A'),wishlist:list,evidence:wishlistEvidenceAccess(f.db,'A',{owned:true}),now:start,tripLocationConsent:true,
  refresh:()=>{calls++;throw new Error('must not run')},input:{baseRevision:1,wishlistRevision:2,wishlistItemId:'old'}});
 assert.deepEqual([found.status,found.candidate,calls],['refresh_failed',null,0]);
 // Starting again changes nothing, and the earlier reference can still be chosen by its ID.
 const before=stored();
 f.open('A');
 assert.equal(stored(),before);
 assert.deepEqual(f.sources('A').getSearchResult('trip-A','staged_old').savedLabel,null);
 assert.equal(a.selectWishlistSource('trip-A',{baseRevision:2,resultId:'staged_old'}).items.length,3);
});
test('erasure and restore cover a really chosen result, and a surviving traveler is upgraded',t=>{
 const f=fixture(t),label={name,address};
 const a=f.open('A');
 f.access('A').selectWishlistSource('trip-A',{baseRevision:0,resultId:f.stage('A',label)});
 seedOld(f,'B');
 a.receivePrivacyRequest({kind:'delete',confirm:true});
 // An unknown table is still refused, before and after this change.
 f.db.exec('CREATE TABLE owned_unknown(owner_id TEXT)');
 assert.throws(()=>f.runner(),{code:'PRIVACY_ERASURE_SCHEMA_UNSUPPORTED'});
 f.db.exec('DROP TABLE owned_unknown');
 const staged=join(f.dir,'staged.sqlite');
 f.db.prepare('VACUUM INTO ?').run(staged);
 const runner=f.runner(),owners=(db,table)=>db.prepare('SELECT DISTINCT owner_id AS id FROM '+table).all().map(row=>row.id);
 f.time.now+=PRIVACY_GRACE_MS;
 assert.deepEqual(runner.run(),{completed:1,failed:0});
 const tables=['owned_wishlists','owned_wishlist_sources','owned_wishlist_place_identities'];
 for(const table of tables)assert.deepEqual(owners(f.db,table),['B'],table);
 assert.deepEqual(owners(f.db,'owned_wishlist_saved_labels'),[]);
 const options={backupCreatedAt:start,now:f.time.now,journalPath:join(f.dir,'journal.sqlite'),key:Buffer.alloc(32,7)};
 assert.equal(sanitizeFixtureBackup(staged,options).removedAccounts,1);
 const restored=f.keep(new DatabaseSync(staged));
 for(const table of tables)assert.deepEqual(owners(restored,table),['B'],table);
 assert.ok(!restored.prepare('SELECT body FROM owned_wishlists').get().body.includes(OLD.address));
 assert.ok(!restored.prepare('SELECT body FROM owned_wishlist_sources').get().body.includes(OLD.name));
 const [place,text]=f.open('B',staged).readWishlist('trip-B').items;
 assert.deepEqual([place.title,place.duration,place.note,text.title],[PLACE_LABEL_UNAVAILABLE,45,'صباحًا',OLD.name]);
});
test('an account already disabled for erasure does not stop the upgrade of others',t=>{
 const f=fixture(t);
 f.runner();
 seedOld(f,'A');seedOld(f,'B');
 f.db.exec("UPDATE session_accounts SET enabled=0 WHERE id='A'");
 f.open('B');
 const body=owner=>f.db.prepare('SELECT body FROM owned_wishlists WHERE owner_id=?').get(owner).body;
 assert.ok(!body('B').includes(OLD.address));
 assert.equal(f.access('A').readWishlist('trip-A').items[0].title,PLACE_LABEL_UNAVAILABLE);
 assert.equal(f.sources('B').getSearchResult('trip-B','staged_old').savedLabel,null);
 assert.equal(f.sources('A').getSearchResult('trip-A','staged_old').savedLabel,null);
});
