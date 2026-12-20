import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertSchema} from './contract-response-check.mjs';

const readExample=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
const sample=readExample('unified-dated-destination');
const legacy=readExample('unified-trip-lifecycle');
const schemaName='UnifiedDatedDestinationSnapshotProposed';
const fresh=()=>structuredClone(sample.draft);
const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const schema=name=>JSON.parse(contract.split('\n').find(line=>line.startsWith('    '+name+': ')).split(/: (.*)/s)[1]);

test('optional-origin snapshot is proposed opt-in, not a branch of either old reader',()=>{
 for(const name of [schemaName,'UnifiedDatedDestinationBoundaryProposed','UnifiedDatedDestinationJourneyProposed']){
  assert.equal(schema(name)['x-status'],'proposed');
 }
 assert.ok(schema('ReferenceGenerationInputV2Proposed').required.includes('origin'));
 assert.ok(schema('ReferenceWholeJourneyV2Proposed').required.includes('origin'));
 assertSchema('ReferenceWholeJourneyV2Proposed',legacy.preview.journey);
 assertSchema('UnifiedTripSavedProposed',legacy.savedDated);
 assert.throws(()=>assertSchema('ReferenceWholeJourneyV2Proposed',sample.draft.journey));
 assert.throws(()=>assertSchema('UnifiedTripOutcomeProposed',sample.draft));
 assert.throws(()=>assertSchema('UnifiedTripSavedProposed',{...sample.draft,status:'saved'}));
});

test('requested travel dates and unknown cities coexist with a complete provisional destination program',()=>{
 const {request,draft,save}=sample,j=draft.journey;
 assertSchema('UnifiedTripRequestProposed',request);
 assertSchema(schemaName,draft);
 assertSchema('UnifiedTripSaveProposed',save);
 assert.equal(request.intent,'plan');
 assert.deepEqual(draft.context,request.context);
 assert.deepEqual(draft.timing,request.timing);
 assert.deepEqual(draft.context.origin,{value:null,source:'unknown'});
 assert.deepEqual(draft.context.returnCity,{value:null,source:'unknown'});
 assert.equal(draft.readiness,'conditional');
 assert.equal(draft.bookingExecuted,false);
 assert.equal(j.estimatedTotalCost,null);
 assert.equal(j.outbound.segment,null);
 assert.equal(j.return.segment,null);
 assert.equal(j.outbound.status,'unresolved');
 assert.equal(j.return.status,'unresolved');
 assert.ok(j.outbound.place.name);
 assert.ok(j.return.place.name);
 assert.deepEqual(j.referencePlan.days.map(day=>day.date),['2026-12-22','2026-12-23','2026-12-24','2026-12-25']);
 assert.deepEqual(j.stops,legacy.preview.journey.stops);
 assert.deepEqual(j.lodging,legacy.preview.journey.lodging);
 assert.deepEqual(j.intercity,legacy.preview.journey.travelSegments.filter(segment=>segment.role==='intercity'));
 assert.deepEqual(j.dayBindings,legacy.preview.journey.dayBindings);
 assert.deepEqual(j.referencePlan.days[1].visits.map(visit=>[visit.protectedActivityId,visit.start,visit.durationMinutes]),
  [['fixture-protected-appointment',600,360]]);
});

test('a known outbound end and unknown return end have separate transport states',()=>{
 const draft=fresh(),j=draft.journey;
 draft.context.origin={value:'الرياض',source:'account'};
 j.outbound.status='segment_available';
 j.outbound.segment=structuredClone(legacy.preview.journey.travelSegments[0]);
 assertSchema(schemaName,draft);
 assert.equal(j.outbound.segment.role,'outbound');
 assert.equal(j.outbound.segment.fromStopId,'origin');
 assert.equal(j.outbound.segment.toStopId,j.stops[0].id);
 assert.equal(j.return.segment,null);
 assert.equal(j.estimatedTotalCost,null);
});

test('an unknown outbound end does not prevent a distinct known return city',()=>{
 const draft=fresh(),j=draft.journey;
 draft.context.returnCity={value:'الرياض',source:'typed'};
 j.return.status='segment_available';
 j.return.segment={...legacy.preview.journey.travelSegments.at(-1),toStopId:'return_city'};
 assertSchema(schemaName,draft);
 assert.equal(j.return.segment.role,'return');
 assert.equal(j.return.segment.fromStopId,j.stops.at(-1).id);
 assert.equal(j.return.segment.toStopId,'return_city');
 assert.equal(j.outbound.segment,null);
 assert.equal(j.estimatedTotalCost,null);
});

test('an unresolved travel date can be explicit without a fictitious destination night',()=>{
 const draft=fresh(),j=draft.journey;
 j.pendingTravelDates=[j.referencePlan.days.at(-1).date];
 j.referencePlan.days.pop();
 j.dayBindings.pop();
 assertSchema(schemaName,draft);
 assert.deepEqual(j.pendingTravelDates,['2026-12-25']);
 assert.equal(j.lodging.flatMap(group=>group.nights).includes('2026-12-25'),false);
 assert.deepEqual([...j.referencePlan.days.map(day=>day.date),...j.pendingTravelDates],['2026-12-22','2026-12-23','2026-12-24','2026-12-25']);
 assert.equal(draft.timing.endDate,'2026-12-25');
});

test('preview and saved representations carry identical data and no authorization reference',()=>{
 const saved={...fresh(),status:'saved'};
 assertSchema(schemaName,saved);
 const readBack=JSON.parse(JSON.stringify(saved));
 assert.deepEqual(readBack,saved);
 assert.deepEqual({...readBack,status:'preview'},sample.draft);
 assert.equal(sample.save.resultRevision,saved.revision);
 assert.equal(sample.save.draftId,saved.draftId);
 assert.equal(sample.save.requestId,saved.requestId);
 assert.equal(Object.hasOwn(saved,'authorizationRef'),false);
});

const invalid=[
 ['unresolved segment not null',draft=>{draft.journey.outbound.segment=legacy.preview.journey.travelSegments[0]}],
 ['available segment is null',draft=>{draft.journey.outbound.status='segment_available'}],
 ['invented total cost',draft=>{draft.journey.estimatedTotalCost=0}],
 ['confirmed readiness',draft=>{draft.readiness='ready'}],
 ['booking executed',draft=>{draft.bookingExecuted=true}],
 ['credential persisted',draft=>{draft.authorizationRef=sample.request.authorizationRef}],
 ['missing intercity',draft=>{delete draft.journey.intercity}],
 ['missing lodging',draft=>{delete draft.journey.lodging}],
 ['omitted pending dates',draft=>{delete draft.journey.pendingTravelDates}]
];
for(const [name,mutate] of invalid){
 test('proposed shape rejects '+name,()=>{
  const draft=fresh();
  mutate(draft);
  assert.throws(()=>assertSchema(schemaName,draft));
 });
}
