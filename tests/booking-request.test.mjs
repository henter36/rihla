import test from 'node:test';
import assert from 'node:assert/strict';
import {newBookingRequest,approveBookingRequest,beginBookingDispatch,recordBookingDispatch,recordBookingReply} from '../server/booking-request.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const terms={recipientId:'restaurant-1',serviceType:'restaurant',serviceId:'dinner',date:'2027-01-15',zone:'Europe/Madrid',minute:1140,windowStart:1080,windowEnd:1200,party:3,maxPrice:{minor:0,currency:'EUR'}};
const draft=()=>newBookingRequest({id:'r1',tripId:'t1',terms},{now});
const approved=()=>approveBookingRequest(draft(),{expectedRevision:1,confirm:true,expiresAt:now+60000},{now});
const dispatch=()=>beginBookingDispatch(approved(),{expectedRevision:2,attemptId:'attempt-1'},{now});
const sent=()=>recordBookingDispatch(dispatch(),{expectedRevision:3,attemptId:'attempt-1',outcome:'sent'});
const reply={messageId:'m1',requestId:'r1',recipientId:'restaurant-1',serviceId:'dinner',date:terms.date,zone:terms.zone,minute:terms.minute,party:3,price:{minor:0,currency:'EUR'},outcome:'confirmed',requiresPayment:false,extraDataRequested:false};
const receive=(r,overrides={},extra={})=>recordBookingReply(r,{expectedRevision:r.revision,reply:{...reply,...overrides},sourceVerified:true,threadMatched:true,...extra},{now});
test('explicit approval freezes exact booking request; unknown delivery never permits repeat send',()=>{
 const d=draft();
 assert.throws(()=>approveBookingRequest(d,{expectedRevision:1,confirm:false,expiresAt:now+60000},{now}),{code:'BOOKING_AUTHORIZATION_INVALID'});
 const a=approved();assert.equal(a.status,'approved');assert.deepEqual(a.authorization.terms,terms);
 assert.throws(()=>beginBookingDispatch({...a,terms:{...a.terms,party:5}},{expectedRevision:2,attemptId:'x'},{now}),{code:'BOOKING_AUTHORIZATION_CHANGED'});
 assert.throws(()=>beginBookingDispatch(a,{expectedRevision:2,attemptId:'x'},{now:now+60000}),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
 const unknown=recordBookingDispatch(dispatch(),{expectedRevision:3,attemptId:'attempt-1',outcome:'unknown'});
 assert.equal(unknown.status,'delivery_unknown');
 assert.throws(()=>beginBookingDispatch(unknown,{expectedRevision:4,attemptId:'x'},{now}),{code:'BOOKING_DISPATCH_NOT_AUTHORIZED'});
});
test('verified matching confirmation within approved terms and exact reply replay',()=>{
 const s=sent(),result=receive(s);
 assert.equal(result.status,'confirmed');assert.equal(s.status,'awaiting_reply');
 assert.equal(receive(result,{}, {expectedRevision:s.revision}),result);
 assert.throws(()=>receive(result,{party:5}),{code:'BOOKING_REPLY_UNVERIFIED'});
});
test('price, alternatives, additional personal data or payment always require user decision',()=>{
 for(const overrides of [{minute:1170},{price:null},{price:{minor:100,currency:'EUR'}},{price:{minor:0,currency:'SAR'}},{requiresPayment:true},{extraDataRequested:true},{outcome:'alternative'}]){
  assert.equal(receive(sent(),overrides).status,'needs_action');
 }
 assert.equal(receive(sent(),{outcome:'declined'}).status,'declined');
});
test('unverified sender, wrong thread, stale revision and wrong recipient cannot advance',()=>{
 const s=sent();
 for(const extra of [{sourceVerified:false},{threadMatched:false}]){
  assert.throws(()=>receive(s,{},extra),{code:'BOOKING_REPLY_UNVERIFIED'});
 }
 assert.throws(()=>receive(s,{recipientId:'other'}),{code:'BOOKING_REPLY_MISMATCH'});
 assert.throws(()=>receive(s,{}, {expectedRevision:1}),{code:'BOOKING_REQUEST_STALE'});
 assert.throws(()=>recordBookingDispatch(dispatch(),{expectedRevision:3,attemptId:'wrong',outcome:'sent'}),{code:'BOOKING_DISPATCH_CONFLICT'});
});
test('invalid authorization terms and non-delivered request remain blocked',()=>{
 for(const change of [{date:'2027-02-30'},{minute:1000},{party:0},{maxPrice:{minor:-1,currency:'EUR'}},{zone:'Fake/Zone'}]){
  assert.throws(()=>newBookingRequest({id:'r',tripId:'t',terms:{...terms,...change}},{now}),{code:'BOOKING_REQUEST_INVALID'});
 }
 assert.equal(recordBookingDispatch(dispatch(),{expectedRevision:3,attemptId:'attempt-1',outcome:'not_sent'}).status,'needs_action');
});
