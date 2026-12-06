import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeWishlists,wishlistAccess,wishlistRevision} from '../server/wishlist.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
test('wishlist has independent durable CAS, normalization, owner isolation and trip deletion cascade',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-wishlist-')),path=join(dir,'db.sqlite');
 const db=new DatabaseSync(path),other=new DatabaseSync(path);
 t.after(()=>{other.close();db.close();rmSync(dir,{recursive:true,force:true})});
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,UNIQUE(owner_id,id)); INSERT INTO owned_trips VALUES('a','owner_A',7),('b','owner_B',2);");
 other.exec('PRAGMA foreign_keys=ON');
 initializeWishlists(db,true);
 const a=wishlistAccess(db,'owner_A',{owned:true,clock:()=>now}),stale=wishlistAccess(other,'owner_A',{owned:true,clock:()=>now}),b=wishlistAccess(db,'owner_B',{owned:true,clock:()=>now});
 assert.deepEqual(a.readWishlist('a'),{tripId:'a',revision:0,items:[]});
 assert.throws(()=>b.readWishlist('a'),{status:404});
 assert.throws(()=>b.addWishlistItem('a',{baseRevision:0,item:{title:'Private',place:'Private'}}),{status:404});
 const item={title:' Flower Garden ',place:'Park',duration:30};
 const first=a.addWishlistItem('a',{baseRevision:0,item});
 assertSchema('Wishlist',first);assert.equal(first.items[0].addedAt,new Date(now).toISOString());
 assert.equal(first.items[0].source,'manual');
 assert.throws(()=>stale.addWishlistItem('a',{baseRevision:0,item:{title:'Other',place:'Other'}}),{code:'WISHLIST_REVISION_CONFLICT'});
 assert.throws(()=>a.addWishlistItem('a',{baseRevision:1,item:{title:'flower   garden',place:'PARK'}}),{code:'WISHLIST_DUPLICATE'});
 assert.throws(()=>a.addWishlistItem('a',{baseRevision:1,item:{title:'Other',place:'Other',id:'forged'}}),{status:400});
 assert.equal(db.prepare("SELECT revision FROM owned_trips WHERE id='a'").get().revision,7);
 assert.deepEqual(stale.readWishlist('a'),first);
 assert.throws(()=>b.removeWishlistItem('a',first.items[0].id,1),{status:404});
 assert.throws(()=>a.removeWishlistItem('a',first.items[0].id,0),{status:409});
 assert.throws(()=>a.removeWishlistItem('a','unknown',1),{status:404});
 assert.deepEqual(a.removeWishlistItem('a',first.items[0].id,1),{tripId:'a',revision:2,items:[]});
 assert.deepEqual(b.readWishlist('b'),{tripId:'b',revision:0,items:[]});
 db.prepare("DELETE FROM owned_trips WHERE id='a'").run();
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlists').get().n,0);
 assert.throws(()=>a.readWishlist('a'),{status:404});
});
test('legacy fixture supports 100 entries, rejects overflow, and strict revision query',t=>{
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE trips(id TEXT PRIMARY KEY); INSERT INTO trips VALUES('a')");
 initializeWishlists(db,false);
 const list=wishlistAccess(db,'local-development',{owned:false,clock:()=>now});
 for(let i=0;i<100;i++){list.addWishlistItem('a',{baseRevision:i,item:{title:'Visit '+i,place:'Park'}})}
 assert.equal(list.readWishlist('a').items.length,100);
 assert.throws(()=>list.addWishlistItem('a',{baseRevision:100,item:{title:'Overflow',place:'Park'}}),{code:'WISHLIST_CAPACITY'});
 assert.equal(list.readWishlist('a').revision,100);
 assert.equal(wishlistRevision(new URLSearchParams('baseRevision=0')),0);
 for(const query of ['','baseRevision=-1','baseRevision=1.2','baseRevision=1&baseRevision=2','baseRevision=9007199254740991','baseRevision=1&ownerId=x']){
  assert.throws(()=>wishlistRevision(new URLSearchParams(query)),{status:400});
 }
});
