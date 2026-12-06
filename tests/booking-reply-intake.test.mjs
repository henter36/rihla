import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createBookingReplyIntake} from '../server/booking-reply-intake.mjs';
import {newBookingRequest,approveBookingRequest,beginBookingDispatch,recordBookingDispatch,recordBookingReply} from '../server/booking-request.mjs';
const now=Date.parse('2027-01-01'),key=Buffer.alloc(32,2),auth=Buffer.alloc(32,3),replyDomain='reply.example.invalid';
const ownerId='owner_A',requestId='req-1',recipientId='venue-1';
const address='booking-'+createHmac('sha256',key).update(JSON.stringify(['rihla-booking-reply-v1',ownerId,requestId])).digest('hex').slice(0,48)+'@'+replyDomain;
const terms={recipientId,serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
const facts={serviceId:'dinner',date:terms.date,zone:terms.zone,minute:terms.minute,party:3,price:{minor:0,currency:'EUR'},outcome:'confirmed',requiresPayment:false,extraDataRequested:false};
const event={recipient:address,sender:'restaurant@example.invalid',senderAuthenticated:true,messageId:'<reply-1@example.invalid>',inReplyTo:'<outbound-1@example.invalid>',evidence:'provider_structured',facts};
const binding={ownerId,requestId,recipientId,expectedSender:event.sender,outboundRfcMessageId:event.inReplyTo};
function ready(){
 const d=newBookingRequest({id:requestId,tripId:'t1',terms},{now});
 const a=approveBookingRequest(d,{expectedRevision:1,confirm:true,expiresAt:now+60000},{now});
 const s=beginBookingDispatch(a,{expectedRevision:2,attemptId:'attempt-1'},{now});
 return recordBookingDispatch(s,{expectedRevision:3,attemptId:'attempt-1',outcome:'sent'});
}
function signed(e=event,timestamp=now){
 const raw=Buffer.from(JSON.stringify(e));
 const signature=createHmac('sha256',auth).update('rihla-booking-reply-intake-v1\0'+String(timestamp)+'\0').update(raw).digest('hex');
 return [raw,{timestamp,signature}];
}
function setup(t,overrides={}){
 let request=ready(),writes=0,reads=0;
 const intake=createBookingReplyIntake({signingKey:auth,replyKey:key,replyDomain,clock:()=>now,lookupBinding:()=>binding,loadRequest:(o,id)=>{assert.equal(o,ownerId);assert.equal(id,requestId);reads++;return request},applyReply:(o,id,input)=>{assert.equal(o,ownerId);assert.equal(id,requestId);writes++;request=recordBookingReply(request,input,{now});return request},...overrides});
 t.after(()=>intake.close());
 return {intake,writes:()=>writes,reads:()=>reads,request:()=>request};
}
test('signed verified structured reply updates exact owner request and replay is idempotent',t=>{
 const f=setup(t);
 assert.deepEqual(f.intake.receive(...signed()),{status:'applied',requestId,requestStatus:'confirmed'});
 assert.deepEqual(f.intake.receive(...signed()),{status:'duplicate',requestId});
 assert.equal(f.writes(),1);
 assert.match(f.request().reply.messageId,/^[a-f0-9]{64}$/);
});
test('invalid signature, stale signature and spoofed sender or wrong thread never write',t=>{
 const f=setup(t),[raw,headers]=signed();
 assert.throws(()=>f.intake.receive(raw,{...headers,signature:'0'.repeat(64)}),{status:401});
 assert.throws(()=>f.intake.receive(...signed(event,now-300001)),{status:401});
 for(const changes of [{senderAuthenticated:false},{sender:'other@example.invalid'},{inReplyTo:'<other@example.invalid>'},{recipient:'booking-'+'0'.repeat(48)+'@'+replyDomain}]){
  assert.throws(()=>f.intake.receive(...signed({...event,...changes})),{status:403});
 }
 assert.equal(f.writes(),0);assert.equal(f.reads(),0);
});
test('unstructured and model-candidate replies never confirm even with exact facts',t=>{
 const f=setup(t);
 for(const e of [{...event,evidence:'unstructured',facts:null},{...event,evidence:'model_candidate'},{...event,facts:{serviceId:'dinner'}}]){
  assert.equal(f.intake.receive(...signed(e)).status,'review_required');
 }
 assert.equal(f.writes(),0);
});
test('verified reply outside approved limits is routed to needs_action',t=>{
 const f=setup(t);
 const r=f.intake.receive(...signed({...event,facts:{...facts,price:{minor:100,currency:'EUR'}}}));
 assert.equal(r.requestStatus,'needs_action');assert.equal(f.writes(),1);
});
test('failed persistence is not a successful receipt; missing binding and wrong owner fail closed',t=>{
 const f=setup(t,{applyReply:()=>{throw Error('database unavailable')}});
 assert.throws(()=>f.intake.receive(...signed()),/database unavailable/);
 const g=setup(t,{lookupBinding:()=>null});
 assert.throws(()=>g.intake.receive(...signed()),{status:404});
 const h=setup(t,{lookupBinding:()=>({...binding,ownerId:'owner_B'})});
 assert.throws(()=>h.intake.receive(...signed()),{status:403});
});
