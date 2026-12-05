import test from 'node:test';
import assert from 'node:assert/strict';
import {matchBookingActivities,bookingLinkProgress} from '../server/booking-match.mjs';
const visit=(id,extra={})=>({id,title:'Museum',place:'Venue',start:600,duration:60,...extra});
const trip=activities=>({days:[{id:'d1',activities},{id:'d2',activities:[visit('other-day')]}]});
const service={dayId:'d1',title:'Museum',place:'Venue',start:600,duration:60};
test('unique exact match is selectable but never mutates the trip',()=>{
  const t=trip([visit('a')]),before=structuredClone(t);
  const [m]=matchBookingActivities(t,service);
  assert.equal(m.activityId,'a');assert.equal(m.confidence,1);assert.equal(m.selectable,true);
  assert.deepEqual(t,before);
});
test('ambiguous exact matches remain separate and stable',()=>{
  const matches=matchBookingActivities(trip([visit('z'),visit('a')]),service);
  assert.deepEqual(matches.map(x=>x.activityId),['a','z']);
  assert.ok(matches.every(x=>x.selectable));
});
test('unrelated, distant, already booked and lodging activities are not suggestions',()=>{
  const t=trip([visit('unrelated',{place:'Elsewhere'}),visit('later',{start:900}),visit('booked',{bookingKey:'test'}),visit('lodging-slot:1')]);
  assert.deepEqual(matchBookingActivities(t,service),[]);
});
test('overlapping or near windows require review without moving an activity',()=>{
  const [m]=matchBookingActivities(trip([visit('a',{start:610,fixed:true})]),service);
  assert.equal(m.reason,'time_conflict');assert.equal(m.selectable,false);assert.equal(m.confidence,0.75);
});
test('normalized identity is evidence for review, not permission to overwrite labels',()=>{
  const [m]=matchBookingActivities(trip([visit('a',{title:'  MUSEUM  '})]),service);
  assert.equal(m.reason,'identity_review');assert.equal(m.selectable,false);
});
test('completed or resumed day never produces a link suggestion',()=>{
  const t=trip([visit('a',{completed:true})]);assert.deepEqual(matchBookingActivities(t,service),[]);
  t.days[0].activities=[visit('a')];t.days[0].activeResume={};assert.deepEqual(matchBookingActivities(t,service),[]);
});

test('link progress counts the latest active explicit links without inventing a total',()=>{
  const linked={bookingKey:'a',status:'confirmed',linkedActivity:true};
  const unlinked={bookingKey:'b',status:'confirmed',linkedActivity:false};
  assert.deepEqual(bookingLinkProgress([]),{done:null,total:null});
  assert.deepEqual(bookingLinkProgress([{bookingKey:'old',status:'confirmed'}]),{done:null,total:null});
  assert.deepEqual(bookingLinkProgress([linked,unlinked,{...linked}]),{done:1,total:null});
  assert.deepEqual(bookingLinkProgress([linked,{...linked,status:'cancelled'}]),{done:0,total:null});
});
