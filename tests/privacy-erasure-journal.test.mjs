import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openErasureJournal,accountFingerprint} from '../server/privacy-erasure-journal.mjs';
test('separate journal retains irreversible claims across restart without storing raw owner IDs',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-journal-')),path=join(dir,'journal.sqlite'),data=join(dir,'travel.sqlite'),key=Buffer.alloc(32,7);
 t.after(()=>rmSync(dir,{recursive:true,force:true}));writeFileSync(data,'fixture');
 const claim={id:'request-A',ownerId:'owner_A',createdAt:100,claimedAt:604800100};
 assert.throws(()=>openErasureJournal(data,{key,create:true,excludePath:data}),{code:'ERASURE_JOURNAL_MUST_BE_SEPARATE'});
 assert.throws(()=>openErasureJournal(path,{key,excludePath:data}),{code:'ENOENT'});
 let j=openErasureJournal(path,{key,create:true,excludePath:data});
 assert.equal(j.claim(claim),claim.claimedAt);
 assert.equal(j.claim({...claim,claimedAt:claim.claimedAt+10}),claim.claimedAt);
 assert.throws(()=>j.claim({...claim,claimedAt:claim.claimedAt-1}),{code:'ERASURE_JOURNAL_CLAIM_CONFLICT'});
 assert.throws(()=>j.claim({...claim,ownerId:'owner_B'}),{code:'ERASURE_JOURNAL_CLAIM_CONFLICT'});
 assert.equal(j.list()[0].account_fingerprint,accountFingerprint(key,'owner_A'));
 assert.ok(!JSON.stringify(j.list()).includes('owner_A'));
 assert.equal(j.prune(2e12),0);
 j.close();
 assert.throws(()=>openErasureJournal(path,{key:Buffer.alloc(32,8),excludePath:data}),{code:'ERASURE_JOURNAL_KEY_MISMATCH'});
 j=openErasureJournal(path,{key,excludePath:data});
 try{
  assert.equal(j.list().length,1);
  j.complete(claim.id,claim.claimedAt+100);
  j.complete(claim.id,claim.claimedAt+100);
  assert.throws(()=>j.claim(claim),{code:'ERASURE_JOURNAL_CLAIM_CONFLICT'});
  assert.throws(()=>j.complete(claim.id,claim.claimedAt+101),{code:'ERASURE_JOURNAL_COMPLETION_CONFLICT'});
  const expiry=j.list()[0].retained_until;
  assert.equal(j.prune(expiry-1),0);assert.equal(j.prune(expiry),1);
 }finally{j.close()}
 const alias=join(dir,'alias.sqlite');linkSync(data,alias);
 assert.throws(()=>openErasureJournal(alias,{key,excludePath:data}),{code:'ERASURE_JOURNAL_MUST_BE_SEPARATE'});
});
