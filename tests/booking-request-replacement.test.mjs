import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {setup,create,approve,terms,start} from './booking-request-fixture.mjs';
import {openDispatchJournal} from '../server/booking-dispatch-journal.mjs';
import {createSesBookingSender} from '../server/booking-ses-sender.mjs';
import {bookingRecipientFingerprint} from '../server/booking-recipient-binding.mjs';
import {createBookingDispatcher} from '../server/booking-dispatcher.mjs';
const boundRecipient={id:terms.recipientId,serviceId:terms.serviceId,email:'venue@example.invalid',serviceName:'Dinner'};
const scope={activityId:'visit',serviceName:'Dinner',recipientFingerprint:bookingRecipientFingerprint(boundRecipient)};
function original(f,outcome='not_sent'){
 const item=create(f.a,'r1',scope);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'old-attempt'});
 f.a.recordBookingDispatch('r1',{expectedRevision:3,attemptId:'old-attempt',outcome});
 return item;
}
function replace(f,overrides={}){
 return f.a.replaceBookingRequest({id:'r2',tripId:'a',tripRevision:1,terms,...scope,basedOnRequestId:'r1',expectedPreviousRevision:4,...overrides});
}
test('atomic replacement preserves old evidence and requires fresh approval',t=>{
 const f=setup(t);original(f);
 assert.throws(()=>replace(f,{id:'r1'}),{code:'BOOKING_REQUEST_DUPLICATE'});
 assert.equal(f.a.getBookingRequest('r1').status,'needs_action');
 const next=replace(f);
 assert.equal(next.status,'draft');assert.equal(next.authorization,null);assert.equal(next.basedOnRequestId,'r1');assert.equal(next.retryAttemptId,'old-attempt');
 assert.equal(f.a.getBookingRequest('r1').status,'cancelled');assert.equal(f.a.getBookingRequest('r1').attemptId,'old-attempt');
 assert.throws(()=>replace(f,{id:'r3'}),{code:'BOOKING_REQUEST_STALE'});
 assert.throws(()=>f.a.beginBookingDispatch('r2',{expectedRevision:1,attemptId:'new-attempt'}),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
});
test('unknown outcome cannot be replaced or bypassed by local cancellation',t=>{
 const f=setup(t);original(f,'unknown');
 assert.throws(()=>replace(f),{code:'BOOKING_REQUEST_REPLACEMENT_UNSAFE'});
 f.a.cancelBookingRequest('r1',{expectedRevision:4});
 assert.throws(()=>create(f.a,'r2',{...scope,terms:{...terms,minute:1150}}),{code:'BOOKING_REQUEST_ACTIVITY_ACTIVE'});
});
test('newly approved exact-slot retry consumes matching non-send journal evidence once',async t=>{
 const f=setup(t);original(f);
 const journal=openDispatchJournal(join(f.root,'journal.sqlite'),{key:Buffer.alloc(32,3),create:true,excludePath:f.path});f.handles.push(journal);
 const claim={ownerId:'A',terms,attemptId:'old-attempt',now:start};
 journal.claim(claim);journal.finish({...claim,outcome:'not_sent'});
 replace(f);approve(f.a,'r2');
 let calls=0;
 class Client{async send(){calls++;return {MessageId:'synthetic'}}}
 class Command{constructor(input){this.input=input}}
 const sender=createSesBookingSender({SESv2Client:Client,SendEmailCommand:Command,enabled:true,region:'eu-west-1',fromAddress:'requests@example.invalid',replyDomain:'reply.example.invalid',replyKey:Buffer.alloc(32,2)});
 f.handles.push(sender);
 const dispatcher=createBookingDispatcher({withStore:(owner,fn)=>fn(f.a),resolveRecipient:()=>boundRecipient,sender,journal,archiveOutgoing:()=>true,canDispatch:()=>true,clock:f.clock,newAttemptId:()=> 'new-attempt'});
 const result=await dispatcher.dispatch({ownerId:'A',requestId:'r2',expectedRevision:2});
 assert.equal(result.status,'awaiting_reply');assert.equal(calls,1);
 assert.equal(journal.attemptOutcome(claim),'not_sent');
 assert.equal(journal.attemptOutcome({...claim,attemptId:'new-attempt'}),'sent');
});

test('a verified alternative at a different time requires new approval',t=>{
 const f=setup(t);original(f,'sent');
 const reply={messageId:'reply-1',requestId:'r1',recipientId:terms.recipientId,serviceId:terms.serviceId,date:terms.date,zone:terms.zone,minute:1170,party:terms.party,price:terms.maxPrice,outcome:'alternative',requiresPayment:false,extraDataRequested:false};
 f.a.recordBookingReply('r1',{expectedRevision:4,reply,sourceVerified:true,threadMatched:true});
 assert.throws(()=>replace(f,{expectedPreviousRevision:5}),{code:'BOOKING_REQUEST_RECONCILIATION_REQUIRED'});
 const next=replace(f,{expectedPreviousRevision:5,terms:{...terms,minute:1170}});
 assert.equal(next.status,'draft');assert.equal(next.authorization,null);assert.equal(next.retryAttemptId,undefined);
});

test('cancelling an unsent draft permits re-entering the same terms without releasing a provider claim',t=>{
 const f=setup(t);create(f.a,'r1',scope);
 f.a.cancelBookingRequest('r1',{expectedRevision:1});
 assert.equal(create(f.a,'r2',scope).status,'draft');
});
test('a reported booking that exceeds the price cap cannot be replaced merely by closing it',t=>{
 const f=setup(t);original(f,'sent');
 const reply={messageId:'confirmed-over-price',requestId:'r1',recipientId:terms.recipientId,serviceId:terms.serviceId,date:terms.date,zone:terms.zone,minute:terms.minute,party:terms.party,price:{minor:100,currency:'EUR'},outcome:'confirmed',requiresPayment:false,extraDataRequested:false};
 const pending=f.a.recordBookingReply('r1',{expectedRevision:4,reply,sourceVerified:true,threadMatched:true});
 assert.equal(pending.status,'needs_action');
 assert.throws(()=>replace(f,{expectedPreviousRevision:5,terms:{...terms,minute:1170}}),{code:'BOOKING_REQUEST_REPLACEMENT_UNSAFE'});
 f.a.cancelBookingRequest('r1',{expectedRevision:5});
 assert.throws(()=>create(f.a,'r2',{...scope,terms:{...terms,minute:1170}}),{code:'BOOKING_REQUEST_ACTIVITY_ACTIVE'});
});
