import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeWishlistSources,wishlistSourceAccess,purgeExpiredWishlistSources} from '../server/wishlist-source-store.mjs';

const field=value=>({value,source:'open_data',sourceRef:null,attribution:{name:' Open Places ',url:null},retrievedAt:'2027-01-01T08:00:00.000Z'});
const result=(placeId='place_1',expiresAt=2000)=>({placeId,savedLabel:{name:field(' Puppet Museum '),address:null},expiresAt});
const notFound={code:'WISHLIST_SOURCE_NOT_FOUND',status:404};
const invalid={code:'WISHLIST_SOURCE_INVALID',status:400};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-605-sources-')),path=join(dir,'db.sqlite');
 const db=new DatabaseSync(path);
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(owner_id TEXT,id TEXT,PRIMARY KEY(owner_id,id)); INSERT INTO owned_trips VALUES('A','one'),('A','two'),('B','one');");
 initializeWishlistSources(db);
 let at=1000;
 const access=owner=>wishlistSourceAccess(db,owner,{clock:()=>at});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {db,path,access,time:n=>{at=n}};
}
test('server-generated references round-trip across connections without storing the search query or provider response',t=>{
 const {db,path,access}=setup(t);
 const a=access('A');
 const rows=a.stageSearchResults('one',[result(),result('place_2')]);
 assert.equal(rows.length,2);
 assert.notEqual(rows[0].resultId,rows[1].resultId);
 assert.match(rows[0].resultId,/^[0-9a-f-]{36}$/);
 const other=new DatabaseSync(path);
 t.after(()=>other.close());
 const saved=wishlistSourceAccess(other,'A',{clock:()=>1000}).getSearchResult('one',rows[0].resultId);
 assert.deepEqual(saved,{resultId:rows[0].resultId,placeId:'place_1',expiresAt:2000,savedLabel:{address:null,
  name:{value:'Puppet Museum',source:'open_data',sourceRef:null,attribution:{name:'Open Places',url:null},retrievedAt:'2027-01-01T08:00:00.000Z'}}});
 rows[0].savedLabel.name.value='changed';
 assert.equal(a.getSearchResult('one',rows[0].resultId).savedLabel.name.value,'Puppet Museum');
 assert.deepEqual(Object.keys(JSON.parse(db.prepare('SELECT body FROM owned_wishlist_sources LIMIT 1').get().body)).sort((a,b)=>a.localeCompare(b)),['placeId','savedLabel']);
});
test('identical trip IDs across owners never allow cross-owner or cross-trip reference reads',t=>{
 const {access}=setup(t), a=access('A'), b=access('B');
 const [r]=a.stageSearchResults('one',[result()]);
 for(const [store,trip,id] of [[b,'one',r.resultId],[a,'two',r.resultId],[b,'two',r.resultId],[a,'one','unknown'],[a,'one',null]]){
  assert.throws(()=>store.getSearchResult(trip,id),notFound);
 }
 assert.throws(()=>b.stageSearchResults('two',[result()]),notFound);
});
test('no free-text, client reference, unlicensed fields, missing identity or invalid expiry can be staged',t=>{
 const {db,access}=setup(t),a=access('A');
 assert.deepEqual(a.stageSearchResults('one',[]),[]);
 for(const raw of [
  'a wish',{...result(),resultId:'forged'},{...result(),query:'secret search'},
  {...result(),name:'Google name'},{...result(),address:'Google address'},{...result(),point:{latitude:40,longitude:-3}},
  {...result(),placeId:''},{...result(),expiresAt:1000},{...result(),expiresAt:null},{...result(),hours:'not an hours proof'}
 ]){
  assert.throws(()=>a.stageSearchResults('one',[result(),raw]),invalid);
 }
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_sources').get().n,0);
});
test('a place without an eligible label is staged by its ID; an ineligible label is refused',t=>{
 const {db,access}=setup(t),a=access('A');
 const [bare]=a.stageSearchResults('one',[{...result(),savedLabel:null}]);
 assert.deepEqual(a.getSearchResult('one',bare.resultId),{resultId:bare.resultId,placeId:'place_1',savedLabel:null,expiresAt:2000});
 const google={...result(),savedLabel:{name:{...field('Museum'),source:'google_places'},address:null}};
 assert.throws(()=>a.stageSearchResults('one',[result(),google]),{code:'WISHLIST_LABEL_INVALID',status:400});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_sources').get().n,1);
});
test('expiry is exact, and cleanup does not delete a valid reference for another owner',t=>{
 const {db,access,time}=setup(t),a=access('A'),b=access('B');
 const [x]=a.stageSearchResults('one',[result('a',2000)]);
 const [y]=b.stageSearchResults('one',[result('b',3000)]);
 time(1999);
 assert.equal(a.getSearchResult('one',x.resultId).placeId,'a');
 time(2000);
 assert.throws(()=>a.getSearchResult('one',x.resultId),notFound);
 assert.equal(a.purgeExpired(),1);
 assert.equal(b.getSearchResult('one',y.resultId).placeId,'b');
 assert.equal(purgeExpiredWishlistSources(db,3000),1);
});
test('deletion cascades only for the affected owner and trip; recreating a trip cannot revive its references',t=>{
 const {db,access}=setup(t),a=access('A'),b=access('B');
 const [x]=a.stageSearchResults('one',[result('a')]);
 const [y]=b.stageSearchResults('one',[result('b')]);
 db.prepare('DELETE FROM owned_trips WHERE owner_id=? AND id=?').run('A','one');
 db.prepare('INSERT INTO owned_trips VALUES(?,?)').run('A','one');
 assert.throws(()=>a.getSearchResult('one',x.resultId),notFound);
 assert.equal(b.getSearchResult('one',y.resultId).placeId,'b');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_sources').get().n,1);
});
test('initialization refuses a database without cascading foreign keys',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec('PRAGMA foreign_keys=OFF');
 assert.throws(()=>initializeWishlistSources(db),{code:'WISHLIST_SOURCE_FOREIGN_KEYS_REQUIRED'});
});
