import test from 'node:test';
import assert from 'node:assert/strict';
import {returnPlanConflicts} from '../server/return-plan-conflicts.mjs';
const activity=(id,start,duration,extra={})=>({id,title:id,start,duration,...extra});
const trip={days:[
 {date:'2027-01-04',zone:'Europe/Istanbul',activities:[activity('before',1260,55,{fixed:true}),activity('fixed',1320,30,{fixed:true}),activity('midnight',1410,30,{bookingKey:'booking'})]},
 {date:'2027-01-05',zone:'Europe/Istanbul',activities:[activity('next-day',60,30),activity('after',120,30,{fixed:true})]}
]};
test('return preview detects occupied intervals across midnight without changing activities',()=>{
 const before=structuredClone(trip);
 const found=returnPlanConflicts(trip,{leaveAt:'2027-01-04T21:55:00+03:00',occupiedUntil:'2027-01-05T02:00:00+03:00'});
 assert.deepEqual(found.map(x=>[x.activityId,x.protected]),[['fixed',true],['midnight',true],['next-day',false]]);
 assert.deepEqual(trip,before);
});
test('exact boundaries and empty occupied intervals do not conflict',()=>{
 const leaveAt='2027-01-04T21:55:00+03:00';
 assert.deepEqual(returnPlanConflicts(trip,{leaveAt,occupiedUntil:'2027-01-04T22:00:00+03:00'}),[]);
 assert.deepEqual(returnPlanConflicts(trip,{leaveAt,occupiedUntil:leaveAt}),[]);
 assert.throws(()=>returnPlanConflicts(trip,{leaveAt,occupiedUntil:'invalid'}),/RETURN_INTERVAL_INVALID/);
});
test('ambiguous scheduled local time cannot be interpreted as no conflict',()=>{
 const ambiguous={days:[{date:'2027-10-31',zone:'Europe/Madrid',activities:[activity('fixed',150,15,{fixed:true})]}]};
 assert.throws(()=>returnPlanConflicts(ambiguous,{leaveAt:'2027-10-31T00:00:00Z',occupiedUntil:'2027-10-31T04:00:00Z'}),/AMBIGUOUS_LOCAL_TIME/);
});
