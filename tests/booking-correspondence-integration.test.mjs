import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {createBookingMessageCrypto} from '../server/booking-message-crypto.mjs';
import {createBookingCorrespondenceArchive} from '../server/booking-correspondence-archive.mjs';
import {createBookingReplyIntake} from '../server/booking-reply-intake.mjs';
import {createBookingDispatcher} from '../server/booking-dispatcher.mjs';
import {createSesBookingSender} from '../server/booking-ses-sender.mjs';
import {openDispatchJournal} from '../server/booking-dispatch-journal.mjs';
import {join} from 'node:path';
import {setup as sharedSetup,start,create,approve} from './booking-request-fixture.mjs';
const key=Buffer.alloc(32,2),auth=Buffer.alloc(32,3),replyDomain='reply.example.invalid';
const args={ownerId:'A',requestId:'r1',expectedRevision:2};
const body='Confirmed for 3 guests on 2027-01-15 at 19:00. Total EUR 0. No payment required. No additional information needed.';
const facts={outcome:'confirmed',date:'2027-01-15',minute:1140,party:3,price:{minor:0,currency:'EUR'},requiresPayment:false,extraDataRequested:false};
const evidence={outcome:'Confirmed',date:'2027-01-15',minute:'19:00',party:'3 guests',price:'Total EUR 0',requiresPayment:'No payment required',extraDataRequested:'No additional information needed'};
const response=()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({...facts,evidence})}]}]})});
function fixture(t,{noCrypto=false}={}){
 const crypto=createBookingMessageCrypto({activeKeyId:'v1',keys:new Map([['v1',Buffer.alloc(32,8)]])});
 t.after(()=>crypto.close());
 const f=sharedSetup(t,{messageCrypto:noCrypto?undefined:crypto}),calls=[];
 const withStore=(ownerId,fn)=>fn(ownerId==='A'?f.a:f.b);
 const archive=createBookingCorrespondenceArchive({withStore,key:Buffer.alloc(32,4)});f.handles.push(archive);
 class Client{async send(command){
  const messages=f.a.readBookingRequestMessages('a','r1').items;
  assert.equal(messages.length,1);
  assert.equal(messages[0].text,command.input.Content.Simple.Body.Text.Data);
  calls.push(command.input);return {MessageId:'synthetic-accepted'};
 }}
 class Command{constructor(input){this.input=input}}
 const sender=createSesBookingSender({SESv2Client:Client,SendEmailCommand:Command,enabled:true,region:'eu-west-1',fromAddress:'requests@example.invalid',replyDomain,replyKey:key});
 const journal=openDispatchJournal(join(f.root,'dispatch.sqlite'),{key:Buffer.alloc(32,5),create:true,excludePath:f.path});f.handles.push(sender,journal);
 const dispatcher=createBookingDispatcher({withStore,resolveRecipient:(id,serviceId)=>({id,serviceId,email:'venue@example.invalid',serviceName:'Dinner',language:'es'}),sender,journal,archiveOutgoing:archive.archiveOutgoing,canDispatch:()=>true,clock:f.clock,newAttemptId:()=>'attempt-1'});
 create(f.a);approve(f.a);
 return {...f,calls,archive,dispatcher,withStore};
}
function event(f,changes={}){
 return {recipient:f.calls[0].ReplyToAddresses[0],sender:'venue@example.invalid',senderAuthenticated:true,messageId:'<reply@example.invalid>',inReplyTo:'<sent@example.invalid>',evidence:'unstructured',facts:null,text:body,subject:'Respuesta',language:'es',...changes};
}
function signed(e){
 const raw=Buffer.from(JSON.stringify(e));
 return [raw,{timestamp:start,signature:createHmac('sha256',auth).update('rihla-booking-reply-intake-v1\0'+String(start)+'\0').update(raw).digest('hex')}];
}
function intake(t,f,fetcher){
 const handler=createBookingReplyIntake({signingKey:auth,replyKey:key,replyDomain,clock:f.clock,lookupBinding:()=>({ownerId:'A',requestId:'r1',recipientId:'restaurant',expectedSender:'venue@example.invalid',outboundRfcMessageId:'<sent@example.invalid>'}),loadRequest:(ownerId,id)=>f.withStore(ownerId,s=>s.getBookingRequest(id)),applyReply:(ownerId,id,input)=>f.withStore(ownerId,s=>s.recordBookingReply(id,input)),reviewOptions:{withStore:f.withStore,canProcess:()=>true,env:{RIHLA_BOOKING_REPLY_MODEL_ENABLED:'true',OPENAI_MODEL:'fake',OPENAI_API_KEY:'fake'},fetcher}});
 t.after(()=>handler.close());return handler;
}
test('dispatch and signed reply use encrypted archive before provider and model, with deduplication',async t=>{
 const f=fixture(t);
 assert.equal((await f.dispatcher.dispatch(args)).status,'awaiting_reply');
 let calls=0;
 const handler=intake(t,f,async()=>{
  calls++;assert.equal(f.a.readBookingRequestMessages('a','r1').items.find(x=>x.direction==='received').text,body);
  return response();
 });
 const e=event(f),first=await handler.receiveWithReview(...signed(e));
 assert.equal(first.review.status,'review_required');assert.equal(f.a.getBookingRequest('r1').status,'awaiting_reply');
 assert.equal((await handler.receiveWithReview(...signed(e))).duplicate,true);assert.equal(calls,1);
 const messages=f.a.readBookingRequestMessages('a','r1').items;
 assert.equal(messages.length,2);assert.equal(messages.find(x=>x.direction==='sent').language,'es');assert.equal(messages.find(x=>x.direction==='received').subject,'Respuesta');
 const db=new DatabaseSync(f.path);f.handles.push(db);
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM owned_booking_messages').all()).includes(body));
 assert.throws(()=>f.b.readBookingRequestMessages('a','r1'),{status:404});
});
test('missing archive encryption prevents network dispatch',async t=>{
 const broken=fixture(t,{noCrypto:true});
 assert.equal((await broken.dispatcher.dispatch(args)).status,'needs_action');assert.equal(broken.calls.length,0);

});
test('spoof, missing text, and conflicting replay cannot bypass required archive',async t=>{
 const f=fixture(t);await f.dispatcher.dispatch(args);
 const handler=intake(t,f,async()=>response());
 await assert.rejects(handler.receiveWithReview(...signed(event(f,{sender:'other@example.invalid'}))),{status:403});
 const missing=await handler.receiveWithReview(...signed(event(f,{text:''})));
 assert.equal(missing.archivePending,true);
 assert.throws(()=>handler.receive(...signed(event(f))),{code:'BOOKING_REPLY_ARCHIVED_PATH_REQUIRED'});
 await handler.receiveWithReview(...signed(event(f)));
 await assert.rejects(handler.receiveWithReview(...signed(event(f,{text:'Different response'}))),{code:'BOOKING_MESSAGE_CONFLICT'});
 assert.equal(f.a.readBookingRequestMessages('a','r1').items.length,2);
});
