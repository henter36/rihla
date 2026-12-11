import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const schema=name=>JSON.parse(contract.split('\n').find(line=>line.startsWith('    '+name+': ')).slice(name.length+6));
const keys=(value,name)=>assert.deepEqual(new Set(Object.keys(value)),new Set(schema(name).required),name);
const journey=example.draft.journey;
test('whole journey proposal is separate from existing plan and preserves saved content',()=>{
 assert.equal(schema('ReferencePlanProposed').properties.version.const,1);
 assert.equal(schema('ReferenceWholeJourneyV2Proposed')['x-status'],'proposed');
 keys(example.draft,'ReferenceWholeJourneyDraftV2Proposed');
 keys(example.saved,'ReferenceWholeJourneySavedV2Proposed');
 keys(journey,'ReferenceWholeJourneyV2Proposed');
 assert.deepEqual(example.saved.journey,journey);
 assert.equal(example.saved.revision,example.draft.trip.revision+1);
 assert.equal(journey.bookingExecuted,false);
 assert.equal(example.draft.bookingExecuted,false);
 assert.equal(Object.hasOwn(example.input,'planning'),false);
});
test('whole journey example links ordered cities and return using actual offset arithmetic',()=>{
 const stops=['origin',...journey.stops.map(s=>s.id),'origin'];
 assert.equal(journey.travelSegments.length,stops.length-1);
 journey.stops.forEach(s=>keys(s,'ReferenceCityStopV2Proposed'));
 for(const [i,segment] of journey.travelSegments.entries()){
  keys(segment,'ReferenceJourneyTransportV2Proposed');
  assert.equal(segment.fromStopId,stops[i]);
  assert.equal(segment.toStopId,stops[i+1]);
  assert.equal((Date.parse(segment.arriveAt)-Date.parse(segment.departAt))/60000,segment.durationMinutes);
  assert.equal(segment.timing.basis,'model_estimate');
  assert.equal(segment.bookingStatus,'proposal_only');
  assert.equal(segment.protectedBookingId,null);
  if(segment.cost!==null)assert.equal(segment.cost.fetchedAt,null);
 }
 assert.deepEqual(journey.travelSegments.map(s=>s.role),['outbound','intercity','return']);
 assert.equal(journey.travelSegments[0].durationMinutes,420);
 assert.equal(journey.travelSegments.at(-1).durationMinutes,360);
});
test('whole journey example assigns nonoverlapping nights and preserves separate daily transport',()=>{
 const nights=new Set(),ids=new Set(journey.travelSegments.map(s=>s.id));
 for(const group of journey.lodging){
  keys(group,'ReferenceLodgingGroupV2Proposed');
  const stop=journey.stops.find(s=>s.id===group.stopId);
  assert.ok(stop);
  assert.ok(group.options.some(o=>o.id===group.chosenOptionId));
  assert.equal(group.selection,'proposed');
  for(const night of group.nights){
   assert.ok(night>=stop.arrivalDate&&night<stop.departureDate);
   assert.equal(nights.has(night),false);
   nights.add(night);
  }
  for(const option of group.options){
   keys(option,'ReferenceLodgingOptionV2Proposed');
   assert.equal(option.bookingStatus,'proposal_only');
   assert.equal(option.priceEvidence.basis,'model_estimate');
   assert.equal(option.pricePerNight.fetchedAt,null);
  }
 }
 assert.deepEqual([...nights],['2026-12-22','2026-12-23','2026-12-24']);
 for(const day of journey.referencePlan.days){
  const binding=journey.dayBindings.find(b=>b.dayId===day.id);
  keys(binding,'ReferenceJourneyDayBindingV2Proposed');
  const stop=journey.stops.find(s=>s.id===binding.stopId);
  assert.equal(day.city,stop.city);
  assert.equal(day.zone,stop.zone);
  assert.ok(day.date>=stop.arrivalDate&&day.date<=stop.departureDate);
  if(binding.lodgingGroupId!==null)assert.ok(journey.lodging.some(g=>g.id===binding.lodgingGroupId&&g.stopId===stop.id));
  for(const leg of day.legs){
   assert.equal(ids.has(leg.id),false);
   ids.add(leg.id);
   for(const main of journey.travelSegments){
    assert.ok(Date.parse(leg.arriveAt)<=Date.parse(main.departAt)||Date.parse(leg.departAt)>=Date.parse(main.arriveAt));
   }
  }
 }
});
