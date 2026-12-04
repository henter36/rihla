import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openSessions,SESSION_MAX_MS} from '../server/account-sessions.mjs';

function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-sessions-')),path=join(dir,'sessions.sqlite');
 let time=100000,store=openSessions(path,{clock:()=>time});
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})});
 return {path,get store(){return store},advance:n=>time+=n,reopen(){store.close();store=openSessions(path,{clock:()=>time})}};
}
test('session credentials resolve only to their provisioned account and survive reopen',t=>{
 const h=setup(t);h.store.provision('A');h.store.provision('B');
 const a=h.store.issue('A'),b=h.store.issue('B');
 assert.notEqual(a.token,b.token);assert.equal(h.store.resolve(a.token).id,'A');assert.equal(h.store.resolve(b.token).id,'B');
 assert.equal(h.store.resolve('0'.repeat(64)),null);assert.equal(h.store.resolve('invalid'),null);
 h.reopen();assert.equal(h.store.resolve(a.token).id,'A');
 const raw=new DatabaseSync(h.path);try{
  const rows=raw.prepare('SELECT * FROM account_sessions').all();
  assert.equal(rows.length,2);assert.ok(!JSON.stringify(rows).includes(a.token));assert.ok(!JSON.stringify(rows).includes(b.token));
 }finally{raw.close()}
});
test('expiry, revocation and disabled accounts fail closed',t=>{
 const h=setup(t);h.store.provision('A');h.store.provision('B');
 const expired=h.store.issue('A',100),revoked=h.store.issue('A',200),other=h.store.issue('B',300);
 h.advance(100);assert.equal(h.store.resolve(expired.token),null);
 assert.equal(h.store.revoke(revoked.token),true);assert.equal(h.store.revoke(revoked.token),false);
 assert.equal(h.store.resolve(revoked.token),null);assert.equal(h.store.resolve(other.token).id,'B');
 h.store.disable('B');assert.equal(h.store.resolve(other.token),null);
 assert.throws(()=>h.store.issue('B'),{code:'SESSION_ACCOUNT_DISABLED'});
 h.reopen();assert.equal(h.store.resolve(other.token),null);
});
test('unknown accounts, invalid lifetime and excess sessions rejected',t=>{
 const h=setup(t);assert.throws(()=>h.store.issue('unknown'),{code:'SESSION_ACCOUNT_DISABLED'});
 h.store.provision('A');
 assert.throws(()=>h.store.issue('A',SESSION_MAX_MS+1),{code:'SESSION_INPUT_INVALID'});
 assert.throws(()=>h.store.issue('A',0),{code:'SESSION_INPUT_INVALID'});
 for(let i=0;i<10;i++)h.store.issue('A',100);
 assert.throws(()=>h.store.issue('A'),{code:'SESSION_CAPACITY'});
 h.advance(100);assert.ok(h.store.issue('A').token);
});
