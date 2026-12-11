import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectReferenceWholeJourney} from '../server/reference-whole-journey-diagnostics.mjs';
const fixture=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8')).draft.journey;
const copy=()=>structuredClone(fixture);
const has=(j,code,id)=>inspectReferenceWholeJourney(j).some(x=>x.code===code&&x.subjectId===id);
test('whole journey example has ordered transfers and consistent lodging and remains unchanged',()=>{
 const j=copy();
 assert.deepEqual(inspectReferenceWholeJourney(j),[]);
 assert.deepEqual(j,fixture);
});
test('missing return, wrong destination and incorrect offset duration are diagnosed',()=>{
 const j=copy();
 j.travelSegments.pop();
 j.travelSegments[0].toStopId='sevilla';
 j.travelSegments[0].durationMinutes=300;
 assert.ok(has(j,'JOURNEY_STOP_CHAIN_REVIEW',null));
 assert.ok(has(j,'JOURNEY_STOP_CHAIN_REVIEW','t1'));
 assert.ok(has(j,'JOURNEY_TRANSPORT_TIME_REVIEW','t1'));
});
test('unknown transport times remain unknown and are not replaced with invented values',()=>{
 const j=copy();
 j.travelSegments[0].arriveAt=null;
 const before=structuredClone(j);
 assert.ok(has(j,'JOURNEY_TRANSPORT_TIME_UNKNOWN','t1'));
 assert.deepEqual(j,before);
});
test('duplicate nights and invalid lodging selection are diagnosed without changing the chosen option',()=>{
 const j=copy();
 j.lodging[1].nights=['2026-12-23','2026-12-24'];
 j.lodging[1].chosenOptionId='not-in-group';
 assert.ok(has(j,'JOURNEY_LODGING_NIGHT_REVIEW','s1'));
 assert.ok(has(j,'JOURNEY_LODGING_SELECTION_REVIEW','s1'));
 assert.equal(j.lodging[1].chosenOptionId,'not-in-group');
});
test('daily and main transportation overlaps and duplicate identifiers are diagnosed',()=>{
 const j=copy();
 const leg=j.referencePlan.days[0].legs[0];
 leg.id='t1';
 leg.departAt='2026-12-22T11:00:00+01:00';
 leg.arriveAt='2026-12-22T12:30:00+01:00';
 assert.ok(has(j,'JOURNEY_TRANSPORT_ID_REVIEW','t1'));
 assert.ok(has(j,'JOURNEY_DAILY_TRANSPORT_OVERLAP','t1'));
 j.dayBindings[0].lodgingGroupId='s1';
 assert.ok(has(j,'JOURNEY_DAY_LODGING_REVIEW','d1'));
});
