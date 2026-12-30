import test from 'node:test';
import assert from 'node:assert/strict';
import {elapsed,travelTimingGap,hasTimingGap} from '../mobile/ui/answer-options.cjs';

const segment={id:'outbound',selectedOptionId:'chosen'};
const pair=(departure,arrival)=>({id:'alternative',departure,arrival,durationMinutes:null});
test('invalid travel stamps never manufacture a duration even for unselected alternatives',()=>{
 for(const [departure,arrival] of [
  ['2027-02-29T00:30:00+01:00','2027-02-29T01:30:00+01:00'],
  ['2027-03-01T14:30:00+15:00','2027-03-01T15:30:00+15:00'],
  ['2027-06-01T24:00Z','2027-06-02T01:00Z'],
  ['2027-06-01T12:00Z','2027-06-01T13:00'],
  [null,'2027-06-01T13:00Z']
 ]){
  const option=Object.freeze(pair(departure,arrival));
  assert.equal(elapsed(option),null);
  assert.equal(travelTimingGap(segment,option,[]),true);
  const stated={...option,durationMinutes:48};
  assert.equal(elapsed(stated),48);
  assert.equal(travelTimingGap(segment,stated,[]),true);
 }
});
test('valid local dates use explicit offsets across midnight and the date line',()=>{
 assert.equal(elapsed(pair('2027-06-02T00:00:00+09:00','2027-06-01T19:00:00-07:00')),660);
 assert.equal(elapsed(pair('2027-06-01T23:30:00+02:00','2027-06-02T01:30:00+02:00')),120);
 assert.equal(elapsed(pair('2028-02-29T23:30Z','2028-03-01T00:30Z')),60);
});
test('timing notices follow the affected entry and selected option only',()=>{
 const warnings=[{id:'outbound',code:'TRAVEL_TIMING_UNRESOLVED'},{id:'visit',code:'ENTRY_TIMING_UNRESOLVED'}];
 const option=pair('2027-06-01T23:30Z','2027-06-02T01:30Z');
 assert.equal(travelTimingGap(segment,option,warnings),false);
 assert.equal(travelTimingGap(segment,{...option,id:'chosen'},warnings),true);
 assert.equal(hasTimingGap(warnings,'visit','ENTRY_TIMING_UNRESOLVED'),true);
 assert.equal(hasTimingGap(warnings,'other','ENTRY_TIMING_UNRESOLVED'),false);
 assert.equal(hasTimingGap(warnings,'visit','ENTRY_DURATION_UNRESOLVED'),false);
});
