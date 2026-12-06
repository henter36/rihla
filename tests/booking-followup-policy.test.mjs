import test from 'node:test';
import assert from 'node:assert/strict';
import {assessBookingFollowup} from '../server/booking-followup-policy.mjs';
const now=Date.UTC(2027,0,1,12),hour=3600000;
const request={status:'awaiting_reply',terms:{date:'2027-01-02',zone:'Europe/Madrid',minute:1140}};
const options={now,acceptedAt:now-hour};
const status=(changes={},opts={})=>assessBookingFollowup({...request,...changes},{...options,...opts}).status;
test('wait begins at trusted transport receipt, then becomes due without sending',()=>{
 const pending=assessBookingFollowup(request,options);
 assert.deepEqual(pending,{status:'waiting',reason:'awaiting_response',checkAt:now+23*hour});
 assert.equal(status({}, {acceptedAt:now-24*hour}),'followup_due');
 assert.equal(status({}, {acceptedAt:null}),'review');
 assert.equal(status({}, {acceptedAt:now+hour}),'review');
});
test('a reply, pending review or uncertain delivery never proposes another email',()=>{
 for(const state of ['delivery_unknown','needs_action','dispatching']){assert.equal(status({status:state}), 'review')}
 assert.equal(status({}, {replyObserved:true,acceptedAt:now-30*hour}),'review');
 assert.equal(status({}, {reviewPending:true,acceptedAt:now-30*hour}),'review');
 assert.equal(status({reply:{outcome:'question'}}),'review');
 for(const state of ['confirmed','declined','cancelled']){assert.equal(status({status:state}),'closed')}
 for(const state of ['draft','approved']){assert.equal(status({status:state}),'inactive')}
});
test('local service time controls urgency, including another timezone and midnight',()=>{
 const near={...request,terms:{date:'2027-01-01',zone:'Asia/Riyadh',minute:960}};
 assert.equal(assessBookingFollowup(near,options).reason,'service_time_near');
 const past={...near,terms:{...near.terms,minute:840}};
 assert.equal(assessBookingFollowup(past,options).reason,'service_time_passed');
 assert.equal(status({terms:{...request.terms,zone:'bad zone'}}),'review');
});
test('timing is configurable and invalid policy is rejected',()=>{
 assert.equal(status({}, {delayMs:2*hour,acceptedAt:now-3*hour}),'followup_due');
 assert.throws(()=>assessBookingFollowup(request,{...options,delayMs:0}),{code:'BOOKING_FOLLOWUP_POLICY_INVALID'});
});
