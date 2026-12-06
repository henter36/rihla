import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingFollowupActions} from '../server/booking-followup-actions.mjs';
const now=Date.UTC(2027,0,1,12),hour=3600000;
const trip={id:'trip1',days:[{id:'d1',activities:[{id:'visit'}]}]};
const request={id:'r1',tripId:'trip1',activityId:'visit',attemptId:'a1',status:'awaiting_reply',terms:{date:'2027-01-03',zone:'Europe/Madrid',minute:1140}};
function evaluate({rows=[request],received=[],reviews=[],acceptedAt=now-25*hour,tripId='trip1'}={}){
 const store={get:id=>id===trip.id?trip:null,listBookingRequests:()=>rows,listBookingReplyReviews:()=>reviews,hasBookingReplyMessage:id=>received.includes(id)};
 const journal={acceptanceTime:()=>acceptedAt};
 return bookingFollowupActions({ownerId:'A',store,journal,tripId,clock:()=>now});
}
test('overdue follow-up targets existing booking, not a new booking operation',()=>{
 const [item]=evaluate();
 assert.equal(item.kind,'review_booking_request');assert.deepEqual(item.target,{bookingRequestId:'r1',dayId:'d1',activityId:'visit'});
 assert.equal(item.urgency.reason,'reply_overdue');assert.equal(item.id,evaluate()[0].id);
 assert.deepEqual(evaluate({acceptedAt:now-hour}),[]);
});
test('incoming reply or unknown delivery leads to review, not resend',()=>{
 assert.equal(evaluate({received:['r1']})[0].urgency.reason,'reply_received');
 assert.equal(evaluate({reviews:[{requestId:'r1'}]})[0].urgency.reason,'reply_received');
 assert.equal(evaluate({rows:[{...request,status:'delivery_unknown'}]})[0].urgency.reason,'outcome_requires_review');
 assert.deepEqual(evaluate({rows:[{...request,status:'confirmed'}]}),[]);
});
test('foreign trip never appears and removed activity still has request target',()=>{
 const rows=[{...request,id:'other',tripId:'trip2'},{...request,activityId:'removed'}];
 const items=evaluate({rows});
 assert.equal(items.length,1);assert.deepEqual(items[0].target,{bookingRequestId:'r1'});
 assert.deepEqual(evaluate({tripId:'trip2'}),[]);
});
