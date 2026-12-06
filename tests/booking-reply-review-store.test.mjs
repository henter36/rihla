import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {openFixtureDeletionRunner} from '../server/privacy-delete-runner.mjs';
import {sanitizeFixtureBackup} from '../server/privacy-restore.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';
import {assertSchema} from './contract-response-check.mjs';
const start=Date.parse('2027-01-01T08:00:00Z');
const trip=id=>({id,revision:1,routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1320,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}]});
const terms={recipientId:'restaurant',serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
const input={requestId:'r1',messageKey:'a'.repeat(64),reason:'unverified_reply_facts'};
const facts={outcome:'confirmed',date:'2027-01-15',minute:1140,party:3,price:{minor:0,currency:'EUR'},requiresPayment:false,extraDataRequested:false};
const candidate={facts,unverifiedFields:Object.keys(facts),reviewRequired:true,evidenceType:'model_candidate'};
function setup(t){
 const root=mkdtempSync(join(tmpdir(),'rihla-reply-review-')),path=join(root,'db.sqlite'),handles=[];
 let now=start;const clock=()=>now;
 t.after(()=>{for(const h of handles.toReversed()){h.close()}rmSync(root,{recursive:true,force:true})});
 const sessions=openSessions(path,{clock});handles.push(sessions);sessions.provision('A');sessions.provision('B');
 const open=ownerId=>{const s=openOwnedStore(path,{ownerId,clock});handles.push(s);return s};
 const a=open('A'),b=open('B');a.create(trip('a'));b.create(trip('b'));
 a.createBookingRequest({id:'r1',tripId:'a',tripRevision:1,terms});
 a.approveBookingRequest('r1',{expectedRevision:1,confirm:true,expiresAt:start+60000});
 a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 a.recordBookingDispatch('r1',{expectedRevision:3,attemptId:'attempt-1',outcome:'sent'});
 return {root,path,handles,a,b,open,clock,advance:ms=>{now+=ms}};
}
test('reply queue deduplicates and claims once across connections, with no booking confirmation',t=>{
 const f=setup(t),q=f.a.enqueueBookingReplyReview(input),other=f.open('A');
 assert.equal(q.created,true);assert.equal(other.enqueueBookingReplyReview(input).created,false);
 const processing=other.claimBookingReplyReview(q.item.id,1);
 assert.throws(()=>f.a.claimBookingReplyReview(q.item.id,1),{code:'BOOKING_REPLY_REVIEW_STALE'});
 const result=f.a.finishBookingReplyReview(q.item.id,processing.revision,candidate);
 assert.equal(result.status,'review_required');assert.deepEqual(result.facts,facts);
 assert.equal(f.a.getBookingRequest('r1').status,'awaiting_reply');
 assert.throws(()=>other.claimBookingReplyReview(q.item.id,1),{code:'BOOKING_REPLY_REVIEW_STALE'});
 assert.deepEqual(f.b.listBookingReplyReviews(),[]);
 assert.throws(()=>f.b.enqueueBookingReplyReview(input),{status:404});
});
test('reject extra raw data or invalid facts, unavailable outcome cannot be retried',t=>{
 const f=setup(t),{item}=f.a.enqueueBookingReplyReview(input);
 f.a.claimBookingReplyReview(item.id,1);
 for(const invalid of [{...candidate,text:'private'},{...candidate,facts:{...facts,price:{minor:-1,currency:'EUR'}}},{...candidate,reviewRequired:false}]){
  assert.throws(()=>f.a.finishBookingReplyReview(item.id,2,invalid),{code:'BOOKING_REPLY_CANDIDATE_INVALID'});
 }
 assert.equal(f.a.finishBookingReplyReview(item.id,2,null).status,'unavailable');
 assert.equal(f.a.enqueueBookingReplyReview(input).created,false);
 assert.throws(()=>f.a.claimBookingReplyReview(item.id,3),{code:'BOOKING_REPLY_REVIEW_STALE'});
});
test('privacy export excludes fingerprints; restore freezes analysis; erasure removes review rows',t=>{
 const f=setup(t),{item}=f.a.enqueueBookingReplyReview(input);
 f.a.claimBookingReplyReview(item.id,1);
 const receipt=f.a.generatePrivacyExport({kind:'export',confirm:true}),out=f.a.readPrivacyExport(receipt.id);
 assertSchema('PrivacyExport',out);assert.equal(out.bookingReplyReviews.length,1);
 assert.ok(!JSON.stringify(out.bookingReplyReviews).includes(input.messageKey));
 const db=new DatabaseSync(f.path);f.handles.push(db);
 const staged=join(f.root,'staged.sqlite'),journalPath=join(f.root,'journal.sqlite'),key=Buffer.alloc(32,7);
 db.prepare('VACUUM INTO ?').run(staged);
 const runner=openFixtureDeletionRunner(f.path,{clock:f.clock,key,journalPath,createJournal:true});f.handles.push(runner);
 sanitizeFixtureBackup(staged,{backupCreatedAt:start,now:start,journalPath,key});
 const restored=openOwnedStore(staged,{ownerId:'A',clock:f.clock});f.handles.push(restored);
 assert.equal(restored.listBookingReplyReviews()[0].status,'unavailable');
 f.a.receivePrivacyRequest({kind:'delete',confirm:true});f.advance(PRIVACY_GRACE_MS);
 assert.deepEqual(runner.run(),{completed:1,failed:0});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_booking_reply_reviews').get().n,0);
});
