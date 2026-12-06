import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createBookingReplyIntake} from '../server/booking-reply-intake.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openSessions} from '../server/account-sessions.mjs';
const start=Date.parse('2027-01-01T08:00:00Z');
const trip=id=>({id,revision:1,routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1320,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}]});
const terms={recipientId:'restaurant',serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
const facts={outcome:'confirmed',date:'2027-01-15',minute:1140,party:3,price:{minor:0,currency:'EUR'},requiresPayment:false,extraDataRequested:false};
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
 const intake=adapter(t,f,async()=>{calls++;return response()});
 const [a,b]=await Promise.all([intake.receiveWithReview(...signed()),intake.receiveWithReview(...signed())]);
 assert.equal(calls,1);assert.equal(a.review.status,'review_required');assert.equal(b.duplicate,true);
 assert.deepEqual(a.review.facts,facts);assert.equal(f.a.getBookingRequest('r1').status,'awaiting_reply');
 assert.equal(f.a.listBookingReplyReviews().length,1);assert.deepEqual(f.b.listBookingReplyReviews(),[]);
 assert.ok(!JSON.stringify(a).includes(body));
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
