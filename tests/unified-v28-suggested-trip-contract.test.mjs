import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {readUnifiedSavedFixture} from '../server/unified-saved-fixture-reader.mjs';

const read=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
const sample=read('unified-v28-suggested-trip'),old=read('unified-trip-fixture-transport');
const plan=sample.saved.plan,dates=plan.suggestedDates;
test('v28 proposal is a model-selected date pair, distinct from the original request and saved timing',()=>{
 assertSchema('UnifiedTripRequestProposed',sample.request);
 assertSchema('UnifiedTripFixtureAttemptProposed',sample.draftReady);
 assertSchema('UnifiedTripSaveProposed',sample.save);
 assertSchema('UnifiedTripSavedProposed',sample.saved);
 assertSchema('UnifiedTripFixtureListProposed',sample.list);
 assert.equal(dates.source,'suggestion');
 assert.equal(sample.request.timing.startDate,null);
 assert.equal(sample.request.timing.endDate,null);
 assert.deepEqual(sample.saved.timing,sample.request.timing);
 assert.deepEqual(sample.saved.context,sample.request.context);
 assert.deepEqual(sample.saved.plan,sample.draftReady.outcome.plan);
 assert.equal(sample.saved.id,sample.draftReady.tripId);
 assert.equal(sample.saved.draftId,sample.save.draftId);
 assert.deepEqual(sample.list.trips[0].suggestedDates,dates);
 assert.deepEqual(sample.list.trips[0].timing,sample.request.timing);
 assert.equal(sample.saved.bookingExecuted,false);
});
test('v28 example reuses the full reference journey and explicitly estimates group cost',()=>{
 assert.equal(plan.suggestedProgram.startDate,dates.startDate);
 assert.equal(plan.suggestedProgram.endDate,dates.endDate);
 assert.equal(plan.suggestedProgram.bookingExecuted,false);
 const days=plan.suggestedProgram.referencePlan.days;
 assert.equal(days[0].date,dates.startDate);
 assert.equal(days.at(-1).date,dates.endDate);
 assert.equal(days.length,plan.suggestedDurationDays);
 assert.equal(plan.estimatedCost.unit,'party');
 assert.ok(plan.estimatedCost.min<=plan.estimatedCost.max);
 assert.ok(plan.estimatedCost.basis.includes('اصطناعية'));
 assert.ok(plan.unknownCosts.length);
});
test('legacy shape and native saved reader remain compatible, without creating dates during read',()=>{
 assertSchema('UnifiedTripFixtureAttemptProposed',old.draftReady);
 assertSchema('UnifiedTripFixtureListProposed',old.list);
 for(const trip of [old.saved,sample.saved]){
  const record={version:1,kind:'private_flexible_fixture',resultRevision:1,trip};
  assert.deepEqual(readUnifiedSavedFixture({id:trip.id,revision:trip.revision,body:JSON.stringify(record)}).trip,trip);
 }
 assert.ok(!Object.hasOwn(old.saved.plan,'suggestedDates'));
 assert.equal(old.saved.timing.startDate,null);
});
test('proposal shape cannot mislabel a suggested pair as a traveler choice or add booking claims',()=>{
 for(const suggestedDates of [{...dates,source:'typed'},{...dates,endDate:null},{...dates,bookingExecuted:true}]){
  assert.throws(()=>assertSchema('UnifiedFlexiblePlanProposed',{...plan,suggestedDates}));
 }
 assert.throws(()=>assertSchema('UnifiedFlexiblePlanProposed',{...plan,suggestedProgram:{...plan.suggestedProgram,bookingExecuted:true}}));
});
