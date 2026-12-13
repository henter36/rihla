import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readUnifiedSavedFixture} from '../server/unified-saved-fixture-reader.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
const row=trip=>({id:trip.id,revision:trip.revision,body:JSON.stringify({version:1,kind:'private_flexible_fixture',resultRevision:1,trip})});
const invalid={code:'UNIFIED_SAVED_RECORD_INVALID'};

test('reader preserves both saved shapes in the approved contract, without rebuilding',()=>{
 for(const trip of [sample.savedFlexible,sample.savedDated]){
  const result=readUnifiedSavedFixture(row(trip));
  assert.deepEqual(result.trip,trip);
  assert.notEqual(result.trip,trip);
 }
 assert.equal(readUnifiedSavedFixture(undefined),null);
});
test('unknown or missing fields and nested private authorization are not accepted',()=>{
 for(const change of [
  t=>{t.context.authorizationRef='fixture-private'},
  t=>{delete t.context.party},
  t=>{t.plan.stops[0].suggestedNights=-1},
  t=>{t.bookingExecuted=true},
  t=>{t.kind='unknown'}
 ]){
  const trip=structuredClone(sample.savedFlexible);change(trip);
  assert.throws(()=>readUnifiedSavedFixture(row(trip)),invalid);
 }
});
test('row identity and revision must match the persisted body',()=>{
 const valid=row(sample.savedFlexible);
 assert.throws(()=>readUnifiedSavedFixture({...valid,id:sample.savedFlexible.draftId}),invalid);
 assert.throws(()=>readUnifiedSavedFixture({...valid,revision:2}),invalid);
 assert.throws(()=>readUnifiedSavedFixture({...valid,body:'{'}),invalid);
});
test('invalid dates, conflicting ranges and dangling experience references are diagnosed',()=>{
 for(const change of [
  t=>{t.timing.startDate='2026-02-30'},
  t=>{t.plan.experiences.push({title:'Fixture',reason:'Fixture',stopId:'missing',sourceIds:[]})},
  t=>{t.plan.estimatedCost={min:200,max:100,currency:'SAR',unit:'party',basis:'Fixture'}}
 ]){
  const trip=structuredClone(sample.savedFlexible);change(trip);
  assert.throws(()=>readUnifiedSavedFixture(row(trip)),invalid);
 }
 const trip=structuredClone(sample.savedDated);
 trip.journey.endDate='2026-12-26';
 assert.throws(()=>readUnifiedSavedFixture(row(trip)),invalid);
});
test('legacy and unknown fixture record versions cannot be interpreted as unified trips',()=>{
 const valid=row(sample.savedFlexible);
 for(const change of [r=>{r.version=2},r=>{r.kind='private_trip'},r=>{r.secret='fixture'}]){
  const record=JSON.parse(valid.body);change(record);
  assert.throws(()=>readUnifiedSavedFixture({...valid,body:JSON.stringify(record)}),invalid);
 }
});
