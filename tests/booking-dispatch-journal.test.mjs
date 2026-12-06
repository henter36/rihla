import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openDispatchJournal} from '../server/booking-dispatch-journal.mjs';
const now=Date.parse('2027-01-01'),terms={recipientId:'restaurant-A',serviceId:'dinner',serviceType:'restaurant',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,party:3};
const claim={ownerId:'owner_A',terms,attemptId:'attempt-A',now};
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'rihla-dispatch-')),path=join(root,'journal.sqlite'),data=join(root,'travel.sqlite'),key=Buffer.alloc(32,4),handles=[];
 writeFileSync(data,'fixture');
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(root,{recursive:true,force:true})});
 const open=(create=false)=>{const j=openDispatchJournal(path,{key,create,excludePath:data});handles.push(j);return j};
 return {root,path,data,key,handles,open};
}
test('independent claim is atomic across connections, restart and recreated local request IDs',t=>{
 const f=setup(t),a=f.open(true),b=f.open();
 assert.equal(a.claim(claim),true);assert.equal(b.claim({...claim,attemptId:'attempt-B'}),false);
 const reopened=f.open();
 assert.equal(reopened.claim({...claim,terms:{...terms,party:4},attemptId:'attempt-C'}),false);
 assert.equal(reopened.outcome(claim).outcome,'claimed');
 assert.equal(b.claim({...claim,ownerId:'owner_B'}),true);
 assert.equal(b.claim({...claim,terms:{...terms,minute:1200}}),false); // attempt cannot be reused
 assert.equal(b.claim({...claim,terms:{...terms,minute:1200},attemptId:'attempt-D'}),true);
});
test('unknown delivery remains blocked, outcome updates are idempotent not mutable',t=>{
 const f=setup(t),j=f.open(true);
 j.claim(claim);
 j.finish({...claim,outcome:'unknown'});j.finish({...claim,outcome:'unknown'});
 assert.throws(()=>j.finish({...claim,outcome:'sent'}),{code:'DISPATCH_OUTCOME_CONFLICT'});
 assert.throws(()=>j.finish({...claim,attemptId:'wrong',outcome:'unknown'}),{code:'DISPATCH_OUTCOME_CONFLICT'});
 assert.equal(f.open().claim({...claim,attemptId:'attempt-new'}),false);
 assert.equal(j.outcome(claim).outcome,'unknown');
});
test('explicit configuration rejects missing journal, same file, wrong key and hard link',t=>{
 const f=setup(t);
 assert.throws(()=>f.open(),{code:'ENOENT'});
 assert.throws(()=>openDispatchJournal(f.data,{key:f.key,excludePath:f.data}),{code:'DISPATCH_JOURNAL_MUST_BE_SEPARATE'});
 const alias=join(f.root,'alias.sqlite');linkSync(f.data,alias);
 assert.throws(()=>openDispatchJournal(alias,{key:f.key,excludePath:f.data}),{code:'DISPATCH_JOURNAL_MUST_BE_SEPARATE'});
 f.open(true);
 assert.throws(()=>openDispatchJournal(f.path,{key:Buffer.alloc(32,9),excludePath:f.data}),{code:'DISPATCH_JOURNAL_KEY_MISMATCH'});
});
test('journal stores only fingerprints and bounded retention through service date and restore horizon',t=>{
 const f=setup(t),j=f.open(true);j.claim(claim);
 const db=new DatabaseSync(f.path);f.handles.push(db);
 const stored=db.prepare('SELECT * FROM dispatch_claims').get();
 assert.match(stored.service_key,/^[a-f0-9]{64}$/);assert.match(stored.attempt_key,/^[a-f0-9]{64}$/);
 for(const raw of ['owner_A','restaurant-A','dinner','attempt-A']){
  assert.ok(!JSON.stringify(stored).includes(raw));
 }
 const expiry=Date.parse(terms.date)+37*86400000;
 assert.equal(stored.retained_until,expiry);assert.equal(j.prune(expiry-1),0);
 assert.equal(j.prune(expiry),1);assert.equal(j.outcome(claim),null);
 assert.throws(()=>j.claim({...claim,now:expiry}),{code:'DISPATCH_CLAIM_TIME_INVALID'});
});

test('explicit retry after definite non-send archives prior attempt and consumes release only once',t=>{
 const f=setup(t),a=f.open(true),b=f.open();
 a.claim(claim);a.finish({...claim,outcome:'not_sent'});
 const retry={...claim,attemptId:'retry-1',previousAttemptId:claim.attemptId};
 assert.equal(a.claimRetry(retry),true);
 assert.equal(b.claimRetry({...retry,attemptId:'retry-2'}),false);
 assert.equal(b.attemptOutcome(claim),'not_sent');
 assert.equal(b.attemptOutcome(retry),'claimed');
 assert.equal(b.claim({...claim,terms:{...terms,minute:1200}}),false);
 a.finish({...retry,outcome:'not_sent'});
 assert.equal(b.claimRetry({...retry,attemptId:'retry-2',previousAttemptId:'retry-1'}),true);
 assert.equal(b.attemptOutcome(retry),'not_sent');
 assert.equal(b.attemptOutcome({...retry,attemptId:'retry-2'}),'claimed');
});
test('retry cannot release sent, unknown, claimed, wrong owner, or unrelated service',t=>{
 const f=setup(t),j=f.open(true);
 j.claim(claim);
 const retry={...claim,attemptId:'retry-1',previousAttemptId:claim.attemptId};
 assert.equal(j.claimRetry(retry),false);
 j.finish({...claim,outcome:'unknown'});
 assert.equal(j.claimRetry(retry),false);
 const sent={...claim,attemptId:'sent-1',terms:{...terms,minute:1200}};
 j.claim(sent);j.finish({...sent,outcome:'sent'});
 assert.equal(j.claimRetry({...sent,attemptId:'sent-2',previousAttemptId:sent.attemptId}),false);
 assert.equal(j.claimRetry({...retry,ownerId:'owner_B'}),false);
 assert.equal(j.claimRetry({...retry,terms:{...terms,minute:1300}}),false);
});

test('provider receipt is attempt-bound, immutable and persisted only as fingerprint',t=>{
 const f=setup(t),j=f.open(true),providerMessageId='synthetic-acceptance-id';
 j.claim(claim);
 assert.throws(()=>j.finish({...claim,outcome:'unknown',providerMessageId}),{code:'DISPATCH_PROVIDER_RECEIPT_INVALID'});
 j.finish({...claim,outcome:'sent',acceptedAt:now,providerMessageId});
 const reopened=f.open();
 assert.equal(reopened.matchesProviderReceipt({...claim,providerMessageId}),true);
 for(const different of [{ownerId:'owner_B'},{attemptId:'other'},{providerMessageId:'other'}]){
  assert.equal(reopened.matchesProviderReceipt({...claim,providerMessageId,...different}),false);
 }
 assert.throws(()=>j.finish({...claim,outcome:'sent',providerMessageId:'other'}),{code:'DISPATCH_PROVIDER_RECEIPT_CONFLICT'});
 const db=new DatabaseSync(f.path);f.handles.push(db);
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM dispatch_provider_receipt').all()).includes(providerMessageId));
 j.prune(Date.parse(terms.date)+37*86400000);
 assert.equal(reopened.matchesProviderReceipt({...claim,providerMessageId}),false);
});
