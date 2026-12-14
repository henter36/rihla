import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {readUnifiedSavedFixture} from '../server/unified-saved-fixture-reader.mjs';
import {inspectUnifiedSuggestedPlan} from '../server/unified-trip-diagnostics.mjs';
import {prepareFirstFlexibleTrip} from '../server/unified-flexible-save-candidate.mjs';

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

function candidate(){
 return {request:structuredClone(sample.request),outcome:structuredClone(sample.draftReady.outcome),
  save:structuredClone(sample.save),tripId:sample.saved.id};
}
const codes=(plan,request)=>inspectUnifiedSuggestedPlan(plan,request).map(i=>i.code);
function rejectAtBoundaries(input,code){
 assert.ok(codes(input.outcome.plan,input.request).includes(code),code);
 assert.throws(()=>prepareFirstFlexibleTrip(input),{code:'UNIFIED_FLEXIBLE_SAVE_REVIEW_REQUIRED'});
 const trip={...sample.saved,context:input.request.context,timing:input.request.timing,plan:input.outcome.plan};
 const row={id:trip.id,revision:trip.revision,body:JSON.stringify({version:1,kind:'private_flexible_fixture',resultRevision:1,trip})};
 assert.throws(()=>readUnifiedSavedFixture(row),{code:'UNIFIED_SAVED_RECORD_INVALID'});
}
test('one known date is retained on either side; a mismatching proposal is rejected without rewriting it',()=>{
 for(const field of ['startDate','endDate']){
  const input=candidate();
  input.request.timing[field]=dates[field];
  const trip=prepareFirstFlexibleTrip(input);
  assert.deepEqual(trip.timing,input.request.timing);
  assert.deepEqual(trip.plan.suggestedDates,dates);
  input.request.timing[field]='2026-12-26';
  rejectAtBoundaries(input,'SUGGESTION_CHANGES_KNOWN_DATE');
 }
});
test('holiday boundaries remain independent, including either missing boundary',()=>{
 for(const [startDate,endDate] of [['2026-12-20','2026-12-28'],[null,'2026-12-25'],['2026-12-22',null]]){
  const input=candidate();
  input.request.timing.window={startDate,endDate,label:'إجازة اصطناعية',source:'holiday'};
  const trip=prepareFirstFlexibleTrip(input);
  assert.deepEqual(trip.timing,input.request.timing);
 }
 for(const [startDate,endDate] of [['2026-12-23',null],[null,'2026-12-24']]){
  const input=candidate();
  input.request.timing.window={startDate,endDate,label:'إجازة اصطناعية',source:'holiday'};
  rejectAtBoundaries(input,'SUGGESTION_OUTSIDE_WINDOW');
 }
});
test('suggested program must cover the exact ordered days and known group',()=>{
 const cases=[
  ['SUGGESTED_PROGRAM_DATE_MISMATCH',p=>{p.suggestedProgram.startDate='2026-12-21'}],
  ['SUGGESTED_PROGRAM_DATE_COVERAGE',p=>{p.suggestedProgram.referencePlan.days.splice(1,1)}],
  ['SUGGESTED_PROGRAM_DATE_COVERAGE',p=>{p.suggestedProgram.referencePlan.days.reverse()}],
  ['SUGGESTED_PROGRAM_PARTY_MISMATCH',p=>{p.suggestedProgram.travelers.adults+=1}],
  ['SUGGESTED_DURATION_MISMATCH',p=>{p.suggestedDurationDays+=1}],
  ['REVERSED_DATE_RANGE',p=>{p.suggestedDates.endDate='2026-12-21'}],
  ['SUGGESTED_PLAN_FIELDS_INCOMPLETE',p=>{delete p.suggestedProgram}]
 ];
 for(const [code,mutate] of cases){
  const input=candidate();mutate(input.outcome.plan);rejectAtBoundaries(input,code);
 }
 const input=candidate();input.outcome.plan.suggestedProgram=input.outcome.plan.suggestedProgram.referencePlan;
 assert.deepEqual(codes(input.outcome.plan,input.request),[]);
});
test('group cost is not silently inferred from a per-person estimate or unknown party',()=>{
 const input=candidate();
 input.outcome.plan.estimatedCost.unit='person';
 rejectAtBoundaries(input,'SUGGESTED_GROUP_ESTIMATE_REVIEW');
 input.outcome.plan.estimatedCost.unit='party';
 input.request.context.party={value:null,source:'unknown'};
 rejectAtBoundaries(input,'SUGGESTED_GROUP_ESTIMATE_REVIEW');
 input.outcome.plan.estimatedCost=null;
 rejectAtBoundaries(input,'SUGGESTED_WHOLE_JOURNEY_CONTEXT_MISSING');
 input.outcome.plan.suggestedProgram=input.outcome.plan.suggestedProgram.referencePlan;
 assert.deepEqual(codes(input.outcome.plan,input.request),[]);
 input.outcome.plan.suggestedProgram=null;
 assert.deepEqual(codes(input.outcome.plan,input.request),[]);
 assert.equal(prepareFirstFlexibleTrip(input).plan.estimatedCost,null);
});

test('missing origin or return city allows a conditional daily program but not invented whole-journey facts',()=>{
 for(const field of ['origin','returnCity']){
  const input=candidate();
  input.request.context[field]={value:null,source:'unknown'};
  rejectAtBoundaries(input,'SUGGESTED_WHOLE_JOURNEY_CONTEXT_MISSING');
  input.outcome.plan.suggestedProgram=input.outcome.plan.suggestedProgram.referencePlan;
  assert.deepEqual(codes(input.outcome.plan,input.request),[]);
  const saved=prepareFirstFlexibleTrip(input);
  assert.deepEqual(saved.context[field],{value:null,source:'unknown'});
 }
});
