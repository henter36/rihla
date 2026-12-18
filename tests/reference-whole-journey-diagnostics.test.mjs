import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectWholeJourneyConsistency} from '../server/reference-whole-journey-diagnostics.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const expectedDates={startDate:example.input.startDate,endDate:example.input.endDate};
function fixture(){
 const journey=structuredClone(example.draft.journey);
 return {journey,days:journey.referencePlan.days};
}
function inspect(value,ownedAppointments=[]){
 return inspectWholeJourneyConsistency(value,{expectedDates,ownedAppointments});
}
const has=(result,code)=>result.issues.some(issue=>issue.code===code);

test('approved synthetic whole-journey example passes without modifying stops, anchors, transport or lodging',()=>{
 const value=fixture(),before=structuredClone(value);
 assert.deepEqual(inspect(value),{issues:[],pending:[]});
 assert.deepEqual(value,before);
 assert.throws(()=>inspectWholeJourneyConsistency(value,{expectedDates}),{code:'REFERENCE_WHOLE_CONTEXT_REQUIRED'});
});

test('ordered transport chain, reserved origin and duplicate segment ids cannot silently pass',()=>{
 const value=fixture();
 value.journey.stops[1].id='origin';
 value.journey.travelSegments[1].fromStopId='origin';
 value.journey.travelSegments[1].id=value.journey.travelSegments[0].id;
 const result=inspect(value);
 for(const code of ['WHOLE_STOP_ID_INVALID','WHOLE_TRANSPORT_CHAIN_MISMATCH','WHOLE_TRANSPORT_ID_INVALID']){
  assert.ok(has(result,code),code);
 }
});

test('actual offset arithmetic and stop-local date are checked rather than comparing clock text',()=>{
 const value=fixture();
 const flight=value.journey.travelSegments[0];
 assert.equal(flight.durationMinutes,420);
 flight.durationMinutes=300;
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_TIME_ARITHMETIC'));
 flight.durationMinutes=420;
 flight.departAt='2026-12-21T07:00:00+03:00';
 flight.durationMinutes=1860;
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_LOCAL_DATE_MISMATCH'));
 const other=fixture();
 other.journey.travelSegments[0].arriveAt='2026-12-22T12:00:00+01:00';
 other.journey.travelSegments[0].departAt='2026-12-22T04:00:00Z';
 assert.deepEqual(inspect(other),{issues:[],pending:[]});
});

test('main transport cannot overlap a scheduled visit or a daily leg or reuse its identifier',()=>{
 const value=fixture(),out=value.journey.travelSegments[0],day=value.days[0];
 out.arriveAt='2026-12-22T15:00:00+01:00';out.durationMinutes=600;
 out.id=day.legs[0].id;
 const result=inspect(value);
 for(const code of ['WHOLE_VISIT_TRANSPORT_OVERLAP','WHOLE_DAILY_TRANSPORT_OVERLAP','WHOLE_TRANSPORT_ID_REUSED']){
  assert.ok(has(result,code),code);
 }
});

test('known reversed major transport sequence is surfaced even if an endpoint is unknown',()=>{
 const value=fixture(),first=value.journey.travelSegments[0],second=value.journey.travelSegments[1];
 // Use the same local transfer date at the first stop; the sequence is impossible.
 value.journey.stops[0].arrivalDate='2026-12-24';
 first.arriveAt='2026-12-24T12:00:00+01:00';first.durationMinutes=null;
 second.departAt='2026-12-24T08:00:00+01:00';second.arriveAt=null;second.durationMinutes=null;
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_ORDER_CONFLICT'));
});

test('lodging must belong to a stop, have unique consecutive nights and a valid selected option',()=>{
 const value=fixture(),first=value.journey.lodging[0],second=value.journey.lodging[1];
 first.nights=['2026-12-22','2026-12-24'];first.chosenOptionId='foreign';
 second.nights=['2026-12-24','2026-12-25'];
 const result=inspect(value);
 for(const code of ['WHOLE_LODGING_NIGHTS_INVALID','WHOLE_LODGING_NIGHT_DUPLICATE','WHOLE_LODGING_SELECTION_INVALID']){
  assert.ok(has(result,code),code);
 }
});

test('day binding must point to its city, zone and applicable lodging night, with no duplicate or missing day',()=>{
 const value=fixture();
 value.journey.dayBindings[0].lodgingGroupId='s1';
 value.journey.dayBindings[1].lodgingGroupId=null;
 value.journey.dayBindings[2].dayId='d1';
 value.journey.dayBindings.pop();
 const result=inspect(value);
 for(const code of ['WHOLE_DAY_BINDING_INVALID','WHOLE_DAY_BINDING_MISSING','WHOLE_DAY_LODGING_BINDING_INVALID','WHOLE_DAY_LODGING_BINDING_MISSING']){
  assert.ok(has(result,code),code);
 }
});

test('unknown transport fields and unresolved lodging stay pending without inventing values or blocking by themselves',()=>{
 const value=fixture();
 const flight=value.journey.travelSegments[0],group=value.journey.lodging[0],leg=value.days[0].legs[0];
 flight.departAt=null;flight.arriveAt=null;flight.durationMinutes=null;
 group.chosenOptionId=null;
 leg.departAt=null;leg.arriveAt=null;leg.durationMinutes=null;leg.mode=null;
 const before=structuredClone(value),result=inspect(value);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(new Set(result.pending.map(d=>d.code)),new Set(['WHOLE_TRANSPORT_TIMING_UNKNOWN','WHOLE_LODGING_SELECTION_UNKNOWN','WHOLE_DAILY_TRANSPORT_UNKNOWN']));
 assert.deepEqual(value,before);
});
test('uncovered dates remain a partial result; omitted trusted appointment is never silently accepted',()=>{
 const value=fixture(),day=value.days[1],visit=day.visits[0];
 const trusted={id:'appointment-1',date:day.date,zone:day.zone,title:visit.title,place:visit.place.name,start:visit.start,durationMinutes:visit.durationMinutes};
 assert.ok(has(inspect(value,[trusted]),'PROTECTED_MISSING'));
 visit.kind='protected';visit.protectedActivityId=trusted.id;
 assert.deepEqual(inspect(value,[trusted]),{issues:[],pending:[]});
 visit.start+=15;
 assert.ok(has(inspect(value,[trusted]),'PROTECTED_CONFLICT'));
 value.days.splice(1,1);value.journey.dayBindings.splice(1,1);
 const partial=inspect(value);
 assert.deepEqual(partial.issues,[]);
 assert.ok(partial.pending.some(d=>d.code==='WHOLE_DATE_COVERAGE_PARTIAL'));
});

test('known duration cannot hide a main-transport overlap by omitting one endpoint',()=>{
 const value=fixture(),flight=value.journey.travelSegments[0];
 flight.arriveAt=null;flight.durationMinutes=600;
 const before=structuredClone(value),result=inspect(value);
 assert.ok(has(result,'WHOLE_VISIT_TRANSPORT_OVERLAP'));
 assert.ok(has(result,'WHOLE_DAILY_TRANSPORT_OVERLAP'));
 assert.ok(result.pending.some(d=>d.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
 assert.deepEqual(value,before);
});
test('an unresolved accommodation night remains pending without forcing a hotel',()=>{
 const value=fixture();
 value.journey.lodging.shift();
 for(const b of value.journey.dayBindings.filter(b=>b.stopId==='madrid'))b.lodgingGroupId=null;
 const result=inspect(value);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(result.pending.map(d=>d.code),['WHOLE_LODGING_NIGHT_UNKNOWN','WHOLE_LODGING_NIGHT_UNKNOWN']);
});
