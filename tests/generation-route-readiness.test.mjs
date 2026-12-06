import test from 'node:test';
import assert from 'node:assert/strict';
import {generationRouteReadiness} from '../server/generation-route-readiness.mjs';
const now=Date.parse('2027-01-01T00:00:00Z');
const dayId='d',a={id:'a',fixed:true,start:600,duration:30},b={id:'b',start:700,duration:30};
const edges=[{id:'t1',kind:'transition',fromItemId:'start',toItemId:'item-a',earliestDeparture:540,arrivalDeadline:600},{id:'t2',kind:'transition',fromItemId:'item-a',toItemId:'item-b',earliestDeparture:630,arrivalDeadline:700},{id:'t3',kind:'transition',fromItemId:'item-b',toItemId:'end',earliestDeparture:730,arrivalDeadline:800}];
const preview={trip:{id:'trip',revision:1,days:[{id:dayId,activities:[a,b]}]},model:{days:[{id:dayId,items:[...edges,{id:'item-a',kind:'activity',activityId:'a'},{id:'item-b',kind:'activity',activityId:'b'}]}]}};
const review={status:'route_review_ready',canApprove:true,expiresAt:new Date(now+60000).toISOString(),legs:edges.map(e=>({dayId,transitionId:e.id,status:'provider_estimate_reviewed',departure:e.earliestDeparture,deadline:e.arrivalDeadline,arrival:e.earliestDeparture+10}))};
test('complete exact routes cover both stations, including protected appointment, but not venue availability',()=>{
 const before=JSON.stringify(preview),r=generationRouteReadiness(preview,review,now);
 assert.equal(r.routeReviewed,2);assert.equal(r.activityReady,null);assert.equal(r.rows[0].protected,true);assert.ok(r.rows.every(x=>!x.availabilityConfirmed));assert.equal(JSON.stringify(preview),before);
});
test('expired, blocked, duplicate and missing route evidence cannot certify routes',()=>{
 for(const v of [{...review,expiresAt:new Date(now).toISOString()},{...review,status:'route_review_blocked'},{...review,legs:[...review.legs,review.legs[0]]},{...review,legs:review.legs.slice(1)}])assert.equal(generationRouteReadiness(preview,v,now).routeReviewed,0);
});
test('changed timing or arrival conflict only invalidates affected stations',()=>{
 const v={...review,legs:[{...review.legs[0],arrival:601},...review.legs.slice(1)]};
 assert.equal(generationRouteReadiness(preview,v,now).routeReviewed,1);
 const changed={...review,legs:[review.legs[0],{...review.legs[1],departure:631},review.legs[2]]};
 assert.equal(generationRouteReadiness(preview,changed,now).routeReviewed,0);
});
