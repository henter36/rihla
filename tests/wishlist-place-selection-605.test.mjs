import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeWishlists,wishlistAccess} from '../server/wishlist.mjs';
import {initializeWishlistSources,wishlistSourceAccess} from '../server/wishlist-source-store.mjs';
import {initializeWishlistEvidence} from '../server/wishlist-evidence.mjs';

const now=Date.parse('2027-01-01T08:00:00Z');
const field=value=>({value,source:'model_research',sourceRef:'https://example.test/museum',attribution:null,retrievedAt:new Date(now).toISOString()});
const result=(placeId='museum',name='Museum',address='Calle Museo 1, Madrid')=>({placeId,savedLabel:{name:field(name),address:field(address)},expiresAt:now+60_000});
const manual={title:'my old wish',place:'Madrid',duration:75,note:'keep this',candidateId:'client_supplied',source:'manual'};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-source-selection-')),path=join(dir,'store.sqlite');
 const db=new DatabaseSync(path),other=new DatabaseSync(path);
 t.after(()=>{other.close();db.close();rmSync(dir,{recursive:true,force:true})});
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,UNIQUE(owner_id,id)); INSERT INTO owned_trips VALUES('a','A',7),('b','B',2),('c','A',3);");
 other.exec('PRAGMA foreign_keys=ON');
 initializeWishlists(db,true);initializeWishlistSources(db);initializeWishlistEvidence(db,true);
 let at=now;
 const clock=()=>at;
 const access=(owner='A',retainSelection=()=>true,connection=db)=>wishlistAccess(connection,owner,{owned:true,clock,retainSelection});
 const stage=(raw=result(),tripId='a',owner='A')=>wishlistSourceAccess(db,owner,{clock}).stageSearchResults(tripId,[raw])[0].resultId;
 const count=()=>db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_place_identities').get().n;
 return {db,other,access,stage,count,time:value=>{at=value},clock};
}

test('select a real server result; durable identity is distinct from candidateId and the public item stays unchanged',t=>{
 const {db,other,access,stage,count,clock}=fixture(t);
 const a=access(),ref=stage();
 const first=a.selectWishlistSource('a',{baseRevision:0,resultId:ref});
 assert.equal(first.revision,1);
 const item=first.items[0];
 assert.deepEqual(item,{id:item.id,title:'Museum',place:'Calle Museo 1, Madrid',candidateId:null,source:'discovery',duration:null,note:null,addedAt:new Date(now).toISOString()});
 assert.equal(a.readWishlistPlaceId('a',item.id),'museum');
 assert.equal(access('A',()=>true,other).readWishlistPlaceId('a',item.id),'museum');
 assert.deepEqual(access('A',()=>true,other).readWishlist('a'),first);
 assert.equal(count(),1);
 assert.equal(db.prepare("SELECT revision FROM owned_trips WHERE id='a'").get().revision,7);
 const current=wishlistAccess(db,'A',{owned:true,clock});
 assert.equal(current.selectWishlistSource,undefined);
 assert.equal(current.readWishlistPlaceId,undefined);
 assert.deepEqual(current.readWishlist('a'),first);
});
test('wrong owner, wrong trip, forged fields, stale or expired reference do not change the list or identity table',t=>{
 const {access,stage,count,time}=fixture(t),a=access(),ref=stage();
 for(const input of [{baseRevision:0,resultId:ref,title:'forged'},{baseRevision:0,resultId:ref,placeId:'fake'},{baseRevision:0,resultId:ref,itemId:null}]){
  assert.throws(()=>a.selectWishlistSource('a',input),{code:'WISHLIST_INPUT_INVALID'});
 }
 assert.throws(()=>access('B').selectWishlistSource('b',{baseRevision:0,resultId:ref}),{status:404});
 assert.throws(()=>a.selectWishlistSource('c',{baseRevision:0,resultId:ref}),{status:404});
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:0,resultId:'unknown'}),{status:404});
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:1,resultId:ref}),{code:'WISHLIST_REVISION_CONFLICT'});
 time(now+60_000);
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:0,resultId:ref}),{status:404});
 assert.equal(count(),0);
 assert.deepEqual(a.readWishlist('a'),{tripId:'a',revision:0,items:[]});
});
test('permission to stage the search result is not durable retention permission',t=>{
 const {access,stage,count}=fixture(t),ref=stage();
 for(const policy of [()=>false,()=>undefined,async()=>true]){
  const a=access('A',policy);
  assert.throws(()=>a.selectWishlistSource('a',{baseRevision:0,resultId:ref}),{code:'WISHLIST_SOURCE_RETENTION_REQUIRED'});
  assert.equal(a.readWishlist('a').revision,0);
 }
 assert.equal(count(),0);
});
test('same source place under a different result reference and local name remains a duplicate',t=>{
 const {access,stage,count}=fixture(t),a=access();
 a.selectWishlistSource('a',{baseRevision:0,resultId:stage()});
 const alternate=stage(result('museum','المتحف','مدريد، شارع المتحف'));
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:1,resultId:alternate}),{code:'WISHLIST_DUPLICATE'});
 assert.equal(a.readWishlist('a').revision,1);
 assert.equal(count(),1);
});
test('match a legacy wish in place, retain note/duration/id/time, clear stale hours and disallow silent rematching',t=>{
 const {db,access,stage,count}=fixture(t),a=access();
 const before=a.addWishlistItem('a',{baseRevision:0,item:manual}).items[0];
 db.prepare('INSERT INTO owned_wishlist_evidence VALUES(?,?,?,?)').run('A','a',before.id,'{}');
 assert.equal(a.readWishlistPlaceId('a',before.id),null);
 const matched=a.selectWishlistSource('a',{baseRevision:1,itemId:before.id,resultId:stage()});
 assert.equal(matched.items.length,1);
 const item=matched.items[0];
 assert.deepEqual([item.id,item.duration,item.note,item.addedAt],[before.id,75,'keep this',before.addedAt]);
 assert.equal(item.candidateId,null);
 assert.equal(a.readWishlistPlaceId('a',item.id),'museum');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_evidence').get().n,0);
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:2,itemId:item.id,resultId:stage(result('other'))}),{code:'WISHLIST_ALREADY_MATCHED'});
 assert.equal(count(),1);
});
test('a duplicate match and a failing wishlist write leave both prior evidence and CAS version unchanged',t=>{
 const {db,access,stage,count}=fixture(t),a=access();
 const saved=a.selectWishlistSource('a',{baseRevision:0,resultId:stage()});
 const current=a.addWishlistItem('a',{baseRevision:1,item:manual});
 const id=current.items[1].id;
 db.prepare('INSERT INTO owned_wishlist_evidence VALUES(?,?,?,?)').run('A','a',id,'{}');
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:2,itemId:id,resultId:stage(result('museum','Other Museum'))}),{code:'WISHLIST_DUPLICATE'});
 db.exec("CREATE TRIGGER reject_wishlist_update BEFORE UPDATE ON owned_wishlists BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
 assert.throws(()=>a.selectWishlistSource('a',{baseRevision:2,itemId:id,resultId:stage(result('other','Other Museum'))}),/injected failure/);
 assert.deepEqual(a.readWishlist('a'),current);
 assert.equal(a.readWishlistPlaceId('a',id),null);
 assert.equal(a.readWishlistPlaceId('a',saved.items[0].id),'museum');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_wishlist_evidence').get().n,1);
 assert.equal(count(),1);
});
test('ordinary delete and approval-transaction delete remove the binding, rollback restores it, trip deletion cascades',t=>{
 const {db,access,stage,count}=fixture(t),a=access();
 const ref=stage(),one=a.selectWishlistSource('a',{baseRevision:0,resultId:ref}).items[0];
 db.exec('BEGIN IMMEDIATE');
 a.removeWishlistItemInTransaction('a',one.id,1);
 assert.equal(count(),0);
 db.exec('ROLLBACK');
 assert.equal(a.readWishlistPlaceId('a',one.id),'museum');
 a.removeWishlistItem('a',one.id,1);
 assert.equal(count(),0);
 const two=a.selectWishlistSource('a',{baseRevision:2,resultId:ref}).items[0];
 assert.notEqual(two.id,one.id);
 db.prepare('DELETE FROM owned_trips WHERE owner_id=? AND id=?').run('A','a');
 assert.equal(count(),0);
 assert.throws(()=>a.readWishlistPlaceId('a',two.id),{status:404});
});

test('a refresh started for an old text wish cannot restore its hours after matching',async t=>{
 const {db,access,stage}=fixture(t),a=access();
 const old=a.addWishlistItem('a',{baseRevision:0,item:manual});
 const item=old.items[0];
 const {wishlistCandidate,wishlistEvidenceAccess}=await import('../server/wishlist-evidence.mjs');
 const evidence=wishlistEvidenceAccess(db,'A',{owned:true});
 const trip={id:'a',revision:7,days:[{id:'d',date:'2027-01-02',zone:'Europe/Madrid'}]};
 const hours={sourceKind:'model_research',sourceRef:'old-identity',version:1,tripId:'a',checkedAt:new Date(now).toISOString(),timeZone:'Europe/Madrid',windows:[{date:'2027-01-02',start:600,end:700}],days:{'2027-01-02':{status:'open',kind:'regular'}}};
 let complete;
 const pending=wishlistCandidate({trip,wishlist:old,evidence,input:{baseRevision:7,wishlistRevision:1,wishlistItemId:item.id},now,tripLocationConsent:true,refresh:()=>new Promise(resolve=>{complete=resolve})});
 a.selectWishlistSource('a',{baseRevision:1,itemId:item.id,resultId:stage()});
 complete(hours);
 const response=await pending;
 assert.equal(response.status,'refresh_failed');
 assert.equal(response.candidate,null);
 assert.equal(evidence.read('a',item.id),null);
 const matched=a.readWishlist('a');
 const fresh=await wishlistCandidate({trip,wishlist:matched,evidence,input:{baseRevision:7,wishlistRevision:2,wishlistItemId:item.id},now,tripLocationConsent:true,refresh:()=>({...hours,sourceRef:'chosen-identity'})});
 assert.equal(fresh.status,'refreshed');
 assert.equal(evidence.read('a',item.id).sourceRef,'chosen-identity');
});
