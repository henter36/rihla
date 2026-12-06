import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingRecipientFingerprint} from '../server/booking-recipient-binding.mjs';
import {createOutboundThreadVerifier} from '../server/booking-outbound-thread.mjs';
import {listBookingFollowups} from '../server/booking-followup-service.mjs';
import {createBookingDispatcher} from '../server/booking-dispatcher.mjs';
import {createSesBookingSender} from '../server/booking-ses-sender.mjs';
import {openDispatchJournal} from '../server/booking-dispatch-journal.mjs';
import {join} from 'node:path';
import {start,terms,setup,create,approve} from './booking-request-fixture.mjs';

function fixture(t,overrides={}){
 const f=setup(t),calls=[],archive=[];
 class Client{async send(command){calls.push(command.input);return {MessageId:'synthetic-accepted'}}}
 class Command{constructor(input){this.input=input}}
 const sender=createSesBookingSender({SESv2Client:Client,SendEmailCommand:Command,enabled:true,region:'eu-west-1',fromAddress:'requests@example.invalid',replyDomain:'reply.example.invalid',replyKey:Buffer.alloc(32,2)});
 const journal=openDispatchJournal(join(f.root,'dispatch.sqlite'),{key:Buffer.alloc(32,3),create:true,excludePath:f.path});
 f.handles.push(sender,journal);
 const deps={withStore:(ownerId,fn)=>fn(ownerId==='A'?f.a:f.b),resolveRecipient:(id,serviceId)=>({id,serviceId,email:'venue@example.invalid',serviceName:'Dinner'}),sender,journal,archiveOutgoing:e=>{archive.push(e.prepared.message);return true},canDispatch:()=>true,clock:f.clock,newAttemptId:()=>'attempt-1',...overrides};
 const dispatcher=createBookingDispatcher(deps);
 return {...f,calls,archive,journal,dispatcher,deps};
}
const args={ownerId:'A',requestId:'r1',expectedRevision:2};
test('approved durable request archives before the single send and records provider acceptance',async t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 const result=await f.dispatcher.dispatch(args);
 assert.equal(result.status,'awaiting_reply');assert.equal(f.calls.length,1);assert.equal(f.archive.length,1);
 assert.deepEqual(f.archive[0],f.calls[0]);
 assert.equal(f.journal.attemptOutcome({ownerId:'A',terms,attemptId:'attempt-1'}),'sent');
 await assert.rejects(f.dispatcher.dispatch(args),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
 assert.equal(f.calls.length,1);
});
test('concurrent dispatch claims only once, wrong owner and unapproved requests cannot send',async t=>{
 const f=fixture(t);create(f.a);
 await assert.rejects(f.dispatcher.dispatch({...args,ownerId:'B'}),{code:'BOOKING_REQUEST_NOT_FOUND'});
 await assert.rejects(f.dispatcher.dispatch({...args,expectedRevision:1}),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
 approve(f.a);
 const results=await Promise.allSettled([f.dispatcher.dispatch(args),f.dispatcher.dispatch(args)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.calls.length,1);
});
test('archive failure stops transport and records definite non-send',async t=>{
 const f=fixture(t,{archiveOutgoing:()=>{throw Error('archive unavailable')}});
 create(f.a);approve(f.a);
 const result=await f.dispatcher.dispatch(args);
 assert.equal(result.status,'needs_action');assert.equal(result.reason,'delivery_failed');
 assert.equal(f.calls.length,0);assert.equal(f.journal.attemptOutcome({ownerId:'A',terms,attemptId:'attempt-1'}),'not_sent');
});
test('recover exact accepted attempt after interrupted local update without sending',t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 const claim={ownerId:'A',terms,attemptId:'attempt-1',now:start};
 f.journal.claim(claim);f.journal.finish({...claim,outcome:'sent'});
 assert.equal(f.dispatcher.recover({...args,expectedRevision:3}).status,'awaiting_reply');assert.equal(f.calls.length,0);
});
test('recovery of unrelated or absent attempt remains unknown and never resends',t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 const claim={ownerId:'A',terms,attemptId:'other-attempt',now:start};
 f.journal.claim(claim);f.journal.finish({...claim,outcome:'sent'});
 assert.equal(f.dispatcher.recover({...args,expectedRevision:3}).status,'delivery_unknown');assert.equal(f.calls.length,0);
});

test('provider acceptance timestamp is durable and not inferred from archive or claim time',async t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 const result=await f.dispatcher.dispatch(args);
 const claim={ownerId:'A',terms,attemptId:result.attemptId};
 assert.equal(f.journal.acceptanceTime(claim),start);
 assert.equal(f.journal.acceptanceTime({...claim,attemptId:'other-attempt'}),null);
 assert.equal(f.journal.acceptanceTime({...claim,ownerId:'B'}),null);
 const current=()=>listBookingFollowups({ownerId:'A',store:f.a,journal:f.journal,clock:f.clock});
 assert.equal(current()[0].status,'waiting');
 f.advance(25*3600000);
 assert.equal(current()[0].status,'followup_due');
 f.a.enqueueBookingReplyReview({requestId:'r1',messageKey:'a'.repeat(64),reason:'unverified_reply_facts'});
 assert.equal(current()[0].reason,'reply_received');
});
test('old accepted outcome without timestamp remains under review; invalid receipt rolls back',t=>{
 const f=fixture(t);create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 const claim={ownerId:'A',terms,attemptId:'attempt-1',now:start};
 f.journal.claim(claim);
 assert.throws(()=>f.journal.finish({...claim,outcome:'sent',acceptedAt:start-1}),{code:'DISPATCH_ACCEPTANCE_INVALID'});
 assert.equal(f.journal.attemptOutcome(claim),'claimed');
 f.journal.finish({...claim,outcome:'sent'});
 f.dispatcher.recover({...args,expectedRevision:3});
 assert.equal(listBookingFollowups({ownerId:'A',store:f.a,journal:f.journal,clock:f.clock})[0].reason,'transport_receipt_missing');
});

test('actual observed RFC header is correlated with transport receipt and exact reply alias',async t=>{
 const f=fixture(t),recipient=f.deps.resolveRecipient(terms.recipientId,terms.serviceId);
 create(f.a,'r1',{activityId:'visit',serviceName:'Dinner',recipientFingerprint:bookingRecipientFingerprint(recipient)});approve(f.a);
 const request=await f.dispatcher.dispatch(args);
 const evidence={providerMessageId:'synthetic-accepted',rfcMessageId:'<actual-rfc@provider.example.invalid>',toAddress:recipient.email,replyToAddress:f.calls[0].ReplyToAddresses[0]};
 const verifier=createOutboundThreadVerifier({journal:f.journal,replyKey:Buffer.alloc(32,2),replyDomain:'reply.example.invalid',verifyTransportEvidence:async e=>e});
 f.handles.push(verifier);
 const input={ownerId:'A',request,recipient,transportEvidence:evidence};
 assert.equal((await verifier.verify(input)).outboundRfcMessageId,evidence.rfcMessageId);
 for(const change of [{providerMessageId:'other'},{rfcMessageId:'synthetic-accepted'},{replyToAddress:'other@example.invalid'},{toAddress:'other@example.invalid'}]){
  assert.equal(await verifier.verify({...input,transportEvidence:{...evidence,...change}}),null);
 }
 assert.equal(await verifier.verify({...input,ownerId:'B'}),null);
 assert.equal(await verifier.verify({...input,request:{...request,recipientFingerprint:undefined}}),null);
});
