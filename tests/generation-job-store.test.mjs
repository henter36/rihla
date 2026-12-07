import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
const id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z'),normalized='{"base":"private lodging","destination":"City"}';
test('owner-scoped generation metadata is durable, idempotent and does not retain private input',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-job-')),path=join(dir,'db.sqlite');let a,b,c,d;
 try{
  let at=now;
  a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>at});
  assert.equal(a.claimGenerationJob(id,normalized).created,true);
  assert.equal(a.claimGenerationJob(id,normalized).created,false);
  assert.throws(()=>a.claimGenerationJob(id,'different'),{code:'GENERATION_REQUEST_ID_REUSED'});
  assert.equal(b.readGenerationJob(id),null);
  assert.equal(b.claimGenerationJob(id,'different').created,true);
  assert.equal(a.completeGenerationJob(id,{tripId,revision:1,expiresAt:at+1800000}).status,'draft_ready');
  assert.equal(b.readGenerationJob(id).status,'started');
  assert.throws(()=>a.completeGenerationJob(id,{tripId,revision:2,expiresAt:at+1800000}),{code:'GENERATION_LEDGER_CONFLICT'});
  a.close();a=null;
  c=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  assert.equal(c.claimGenerationJob(id,normalized).created,false);
  assert.equal(c.readGenerationJob(id).draftTripId,tripId);
  assert.equal(c.readGenerationJob(id).draftRevision,1);
  at+=1800000;
  assert.equal(c.readGenerationJob(id).draftTripId,undefined);
  assert.equal(c.claimGenerationJob(id,normalized).created,false);
  d=new DatabaseSync(path);
  const rows=d.prepare('SELECT * FROM owned_attempts').all();
  assert.ok(!JSON.stringify(rows).includes('private lodging'));
  assert.ok(!Object.hasOwn(c.readGenerationJob(id),'input_fingerprint'));
 }finally{d?.close();c?.close();b?.close();a?.close();rmSync(dir,{recursive:true,force:true})}
});
test('legacy attempts cannot be adopted for a new generation job, and claims stay on the existing ledger',()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  assert.equal(store.claimGeneration(id,now),true);
  assert.equal(store.readGenerationJob(id).managed,false);
  assert.throws(()=>store.claimGenerationJob(id,normalized),{code:'GENERATION_ATTEMPT_ALREADY_RECORDED'});
  assert.throws(()=>store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000}),{code:'GENERATION_LEDGER_CONFLICT'});
  const second='33333333-3333-4333-8333-333333333333';
  assert.equal(store.claimGenerationJob(second,normalized).created,true);
  assert.equal(store.claimGeneration(second,now),false);
  store.finishGeneration(second,'blocked');
  assert.equal(store.claimGenerationJob(second,normalized).job.status,'blocked');
 }finally{store.close()}
});
