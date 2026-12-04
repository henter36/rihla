import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openStore} from '../server/store.mjs';
const trip=(id,revision=1)=>({id,revision,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',startPlace:'fixture-base',endPlace:'fixture-base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]});
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-owned-store-')),path=join(dir,'owned.sqlite'),opened=new Set();
 const open=ownerId=>{const store=openOwnedStore(path,{ownerId});opened.add(store);return store};
 const close=s=>{s.close();opened.delete(s)};
 t.after(()=>{for(const s of opened)s.close();rmSync(dir,{recursive:true,force:true})});
 return {path,open,close};
}
test('persistent account ownership survives reopen; list, get and model are scoped',t=>{
 const h=setup(t),a=h.open('account_A'),b=h.open('account_B');
 a.create(trip('trip_A'));b.create(trip('trip_B'));
 assert.deepEqual(a.list().map(x=>x.id),['trip_A']);assert.deepEqual(b.list().map(x=>x.id),['trip_B']);
 assert.equal(b.get('trip_A'),null);assert.equal(b.getModel('trip_A'),null);
 assert.equal(a.getModel('trip_A').id,'trip_A');
 h.close(a);h.close(b);
 const restored=h.open('account_A'),other=h.open('account_B');
 assert.equal(restored.get('trip_A').revision,1);assert.equal(other.get('trip_A'),null);
});
test('other account cannot update any path, add a note, or adopt an existing ID',t=>{
 const h=setup(t),a=h.open('account_A'),b=h.open('account_B'),original=trip('trip_A');
 a.create(original);
 for(const name of ['save','saveRouteReviewed','saveActiveReviewed'])assert.equal(b[name](trip('trip_A',2),1,'d1',[]),false);
 assert.throws(()=>b.addNote('trip_A',{baseRevision:1,dayId:'d1',text:'x'},'note'),{code:'TRIP_NOT_FOUND'});
 assert.throws(()=>b.create(original));
 assert.throws(()=>b.create({...trip('other'),ownerId:'account_A'}),{code:'OWNED_STORE_CLIENT_OWNER_FORBIDDEN'});
 assert.deepEqual(a.get('trip_A'),original);
 assert.equal(a.save(trip('trip_A',2),1),true);
 assert.equal(a.save(trip('trip_A',2),1),false);
});
test('proposals cannot cross owner or trip; DB foreign key and immutable ownership',t=>{
 const h=setup(t),a=h.open('account_A'),b=h.open('account_B');
 a.create(trip('trip_A'));b.create(trip('trip_B'));
 const p={baseRevision:1,next:trip('trip_A',2)};
 a.putProposal('p1',trip('trip_A'),p);
 assert.deepEqual(a.getProposal('p1','trip_A'),p);assert.equal(b.getProposal('p1','trip_A'),null);
 assert.equal(b.getProposal('p1','trip_B'),null);
 assert.throws(()=>b.putProposal('p2',trip('trip_A'),p),{code:'TRIP_NOT_FOUND'});
 b.putProposal('p1',trip('trip_B'),{baseRevision:1,next:trip('trip_B',2)});
 assert.deepEqual(a.getProposal('p1','trip_A'),p);
 const raw=new DatabaseSync(h.path);try{
  raw.exec('PRAGMA foreign_keys=ON');
  assert.throws(()=>raw.prepare('UPDATE owned_trips SET owner_id=? WHERE id=?').run('account_B','trip_A'));
  assert.throws(()=>raw.prepare('INSERT INTO owned_proposals VALUES(?,?,?,?,?)').run('account_B','bad','trip_A',1,'{}'));
 }finally{raw.close()}
});
test('generation attempt and commit are owner scoped and atomic on duplicate trip',t=>{
 const h=setup(t),a=h.open('account_A'),b=h.open('account_B');
 assert.equal(a.claimGeneration('request',1),true);assert.equal(a.claimGeneration('request',2),false);
 assert.throws(()=>b.finishGeneration('request','draft_ready'),{code:'GENERATION_LEDGER_CONFLICT'});
 a.finishGeneration('request','draft_ready');
 assert.equal(b.createGeneratedTrip('request',trip('stolen',2),1,[]),false);
 assert.equal(a.createGeneratedTrip('request',trip('generated',2),1,[]),true);
 assert.equal(a.createGeneratedTrip('request',trip('again',2),1,[]),false);
 assert.equal(b.claimGeneration('request',3),true);b.finishGeneration('request','draft_ready');
 assert.throws(()=>b.createGeneratedTrip('request',trip('generated',2),1,[]));
 assert.equal(b.createGeneratedTrip('request',trip('own_generated',2),1,[]),true);
 assert.equal(b.get('generated'),null);
});
test('research source records remain owner scoped',t=>{
 const h=setup(t),a=h.open('account_A'),b=h.open('account_B');
 a.rememberSources('city',[{url:'https://example.test/a',title:'A'}],'2027-01-01');
 assert.equal(a.listSources('city').length,1);assert.deepEqual(b.listSources('city'),[]);
});
test('missing identity and legacy ownership guessing are rejected without changing trips',t=>{
 const h=setup(t);
 assert.throws(()=>openOwnedStore(h.path),{code:'OWNED_STORE_IDENTITY_REQUIRED'});
 assert.throws(()=>h.open('invalid owner'),{code:'OWNED_STORE_IDENTITY_REQUIRED'});
 const legacy=openStore(h.path);legacy.create(trip('legacy'));legacy.close();
 assert.throws(()=>h.open('account_A'),{code:'OWNED_STORE_LEGACY_MIGRATION_REQUIRED'});
 const restored=openStore(h.path);try{assert.equal(restored.get('legacy').id,'legacy')}finally{restored.close()}
});

test('legacy shared-token store cannot open the owner-scoped database',t=>{
 const h=setup(t),a=h.open('account_A');a.create(trip('private'));
 assert.throws(()=>openStore(h.path),{code:'LEGACY_STORE_OWNED_DATABASE_FORBIDDEN'});
 const b=h.open('account_B');assert.equal(b.get('private'),null);assert.equal(a.get('private').id,'private');
});
