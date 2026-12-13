import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectUnifiedTiming,inspectUnifiedRequest,inspectUnifiedFlexibleOutcome} from '../server/unified-trip-diagnostics.mjs';

const timing={startDate:null,endDate:null,window:null,durationDays:null,season:null};
const request={tripId:null,baseRevision:null,timing,context:{party:{value:null}}};
const codes=issues=>issues.map(x=>x.code);

test('unknown and one-sided travel dates remain unknown without changes',()=>{
 for(const input of [timing,{...timing,startDate:'2026-12-20'},{...timing,endDate:'2026-12-22'},
  {...timing,window:{startDate:'2026-12-20',endDate:'2026-12-30',label:'Fixture holiday'}},
  {...timing,startDate:'2026-12-22',endDate:'2026-12-22'}]){
  const original=structuredClone(input);
  assert.deepEqual(inspectUnifiedTiming(input),[]);
  assert.deepEqual(input,original);
 }
});
test('invalid calendar dates and reversed windows are reported independently',()=>{
 assert.deepEqual(inspectUnifiedTiming({...timing,startDate:'2026-02-30'}),
  [{code:'INVALID_DATE',field:'timing.startDate'}]);
 assert.deepEqual(codes(inspectUnifiedTiming({...timing,startDate:'2026-12-23',endDate:'2026-12-22',
  window:{startDate:'2026-12-30',endDate:'2026-12-20'}})),['REVERSED_DATE_RANGE','REVERSED_DATE_RANGE']);
});
test('existing trip and revision must be paired; unknown child ages are allowed',()=>{
 assert.deepEqual(inspectUnifiedRequest(request),[]);
 assert.deepEqual(inspectUnifiedRequest({...request,tripId:'fixture',baseRevision:1,
  context:{party:{value:{adults:2,children:2,ages:[null,3]}}}}),[]);
 for(const patch of [{tripId:'fixture'},{baseRevision:1}]){
  assert.deepEqual(codes(inspectUnifiedRequest({...request,...patch})),['TRIP_REVISION_PAIR_MISMATCH']);
 }
 assert.deepEqual(codes(inspectUnifiedRequest({...request,context:{party:{value:{adults:1,children:2,ages:[null]}}}})),['CHILD_AGE_COUNT_MISMATCH']);
});
const outcome={sources:[{id:'source1'}],plan:{stops:[{id:'stop1'}],
 experiences:[{stopId:'stop1',sourceIds:['source1']}],estimatedCost:null}};
test('flexible outcome can have unknown cost and no evidence without inventing either',()=>{
 const input={...outcome,plan:{...outcome.plan,experiences:[{stopId:'stop1',sourceIds:[]}]}};
 const before=structuredClone(input);
 assert.deepEqual(inspectUnifiedFlexibleOutcome(input),[]);
 assert.deepEqual(input,before);
});
test('diagnose cost reversal, ambiguous ids and dangling references without repairing plan',()=>{
 const input={sources:[{id:'source1'},{id:'source1'}],plan:{
  stops:[{id:'stop1'},{id:'stop1'}],
  experiences:[{stopId:'missing',sourceIds:['missing']}],estimatedCost:{min:500,max:300}}};
 const before=structuredClone(input);
 assert.deepEqual(codes(inspectUnifiedFlexibleOutcome(input)),
  ['DUPLICATE_ID','DUPLICATE_ID','REVERSED_COST_RANGE','UNKNOWN_STOP_REFERENCE','UNKNOWN_SOURCE_REFERENCE']);
 assert.deepEqual(input,before);
});
