import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createBookingReplyIntake} from '../server/booking-reply-intake.mjs';
import {setup as sharedSetup,start,create,approve} from './booking-request-fixture.mjs';
import {createBookingMessageCrypto} from '../server/booking-message-crypto.mjs';
const facts={outcome:'confirmed',date:'2027-01-15',minute:1140,party:3,price:{minor:0,currency:'EUR'},requiresPayment:false,extraDataRequested:false};
function setup(t,encrypted=true){
 const crypto=createBookingMessageCrypto({activeKeyId:'v1',keys:new Map([['v1',Buffer.alloc(32,8)]])});
 t.after(()=>crypto.close());
 const f=sharedSetup(t,{messageCrypto:encrypted?crypto:undefined});
 create(f.a);approve(f.a);
 f.a.beginBookingDispatch('r1',{expectedRevision:2,attemptId:'attempt-1'});
 f.a.recordBookingDispatch('r1',{expectedRevision:3,attemptId:'attempt-1',outcome:'sent'});
 return f;
}

const key=Buffer.alloc(32,2),auth=Buffer.alloc(32,3),replyDomain='reply.example.invalid';
const recipient='booking-'+createHmac('sha256',key).update(JSON.stringify(['rihla-booking-reply-v1','A','r1'])).digest('hex').slice(0,48)+'@'+replyDomain;
const body='Confirmed for 3 guests on 2027-01-15 at 19:00. Total EUR 0. No payment required. No additional information needed.';
const event={recipient,sender:'venue@example.invalid',senderAuthenticated:true,messageId:'<reply@example.invalid>',inReplyTo:'<sent@example.invalid>',evidence:'unstructured',facts:null,text:body};
const binding={ownerId:'A',requestId:'r1',recipientId:'restaurant',expectedSender:event.sender,outboundRfcMessageId:event.inReplyTo};
const evidence={outcome:'Confirmed',date:'2027-01-15',minute:'19:00',party:'3 guests',price:'Total EUR 0',requiresPayment:'No payment required',extraDataRequested:'No additional information needed'};
const response=()=>({ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({...facts,evidence})}]}]})});
function signed(e=event){
 const raw=Buffer.from(JSON.stringify(e));
 return [raw,{timestamp:start,signature:createHmac('sha256',auth).update('rihla-booking-reply-intake-v1\0'+String(start)+'\0').update(raw).digest('hex')}];
}
function adapter(t,f,fetcher,canProcess=()=>true){
 const intake=createBookingReplyIntake({signingKey:auth,replyKey:key,replyDomain,clock:f.clock,lookupBinding:()=>binding,loadRequest:(ownerId,id)=>{assert.equal(ownerId,'A');return f.a.getBookingRequest(id)},applyReply:(ownerId,id,value)=>{assert.equal(ownerId,'A');return f.a.recordBookingReply(id,value)},reviewOptions:{withStore:(ownerId,fn)=>{assert.equal(ownerId,'A');return fn(f.a)},canProcess,env:{RIHLA_BOOKING_REPLY_MODEL_ENABLED:'true',OPENAI_MODEL:'fake',OPENAI_API_KEY:'fake'},fetcher}});
 t.after(()=>intake.close());return intake;
}
test('authenticated text is analyzed at most once even for concurrent replays',async t=>{
 const f=setup(t);let calls=0;
 const intake=adapter(t,f,async()=>{calls++;assert.equal(f.a.readBookingRequestMessages('a','r1').items[0].text,body);return response()});
 const [a,b]=await Promise.all([intake.receiveWithReview(...signed()),intake.receiveWithReview(...signed())]);
 assert.equal(calls,1);assert.equal(a.review.status,'review_required');assert.equal(b.duplicate,true);
 assert.deepEqual(a.review.facts,facts);assert.equal(f.a.getBookingRequest('r1').status,'awaiting_reply');
 assert.equal(f.a.listBookingReplyReviews().length,1);assert.deepEqual(f.b.listBookingReplyReviews(),[]);
 assert.ok(!JSON.stringify(a).includes(body));
 assert.equal(f.a.readBookingRequestMessages('a','r1').items.length,1);
});
test('invalid sender and missing consent do not invoke model',async t=>{
 const f=setup(t);let calls=0;
 const intake=adapter(t,f,async()=>{calls++;return response()},()=>false);
 await assert.rejects(intake.receiveWithReview(...signed({...event,sender:'other@example.invalid'})),{status:403});
 assert.equal(f.a.listBookingReplyReviews().length,0);
 const result=await intake.receiveWithReview(...signed());
 assert.equal(result.review.status,'pending');assert.equal(calls,0);
});
test('revoked consent in flight discards extracted facts and retry is blocked',async t=>{
 const f=setup(t);let consent=true,calls=0;
 const intake=adapter(t,f,async()=>{calls++;consent=false;return response()},()=>consent);
 const result=await intake.receiveWithReview(...signed());
 assert.equal(result.review.status,'unavailable');assert.equal(result.review.facts,null);
 consent=true;assert.equal((await intake.receiveWithReview(...signed())).duplicate,true);
 assert.equal(calls,1);
});
test('model failure leaves a durable review receipt without retry',async t=>{
 const f=setup(t);let calls=0;
 const intake=adapter(t,f,async()=>{calls++;throw Error('unavailable')});
 const result=await intake.receiveWithReview(...signed());
 assert.equal(result.review.status,'unavailable');assert.equal((await intake.receiveWithReview(...signed())).duplicate,true);
 assert.equal(calls,1);
});

test('archive failure retains a pending review and never invokes the model',async t=>{
 const f=setup(t,false);let calls=0;
 const intake=adapter(t,f,async()=>{calls++;return response()});
 const result=await intake.receiveWithReview(...signed());
 assert.equal(result.archivePending,true);assert.equal(result.review.status,'pending');
 assert.equal(calls,0);assert.equal(f.a.getBookingRequest('r1').status,'awaiting_reply');
});
