import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeWishlistSources,wishlistSourceAccess,purgeExpiredWishlistSources} from '../server/wishlist-source-store.mjs';

const result=(placeId='place_1',expiresAt=2000)=>({placeId,name:' Puppet Museum ',address:' Madrid ',point:{latitude:40.4,longitude:-3.7},retention:'allowed',expiresAt});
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
 assert.deepEqual(saved,{resultId:rows[0].resultId,placeId:'place_1',name:'Puppet Museum',address:'Madrid',point:{latitude:40.4,longitude:-3.7},expiresAt:2000});
 rows[0].point.latitude=0;
 assert.equal(a.getSearchResult('one',rows[0].resultId).point.latitude,40.4);
 assert.deepEqual(Object.keys(JSON.parse(db.prepare('SELECT body FROM owned_wishlist_sources LIMIT 1').get().body)).sort((a,b)=>a.localeCompare(b)),['address','name','placeId','point']);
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
  {...result(),retention:'unknown'},{...result(),retention:'denied'},
  {...result(),placeId:''},{...result(),address:null},{...result(),name:' '},
  {...result(),point:{latitude:91,longitude:0}},{...result(),expiresAt:1000},
  {...result(),expiresAt:null},{...result(),hours:'not an hours proof'}
 ]){
  assert.throws(()=>a.stageSearchResults('one',[result(),raw]),invalid);
 }
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_sources').get().n,0);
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
