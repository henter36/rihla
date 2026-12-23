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

// Synthetic overnight return. No provider call, and no fabricated lodging or
// transfer after reaching the airport. The last day's shared anchor denotes
// the end of the trip, not a claimed transfer or hotel.
function overnightReturn(){
 const value=fixture(),{journey,days}=value;
 const last=journey.stops.at(-1),flight=journey.travelSegments.at(-1),day=days.at(-1);
 last.departureDate='2026-12-24';
 flight.departAt='2026-12-24T22:00:00+01:00';
 flight.arriveAt='2026-12-25T06:00:00+03:00';
 flight.durationMinutes=360;
 journey.lodging.pop();
 journey.dayBindings.at(-2).lodgingGroupId=null;
 Object.assign(day,{city:journey.origin.city,zone:journey.origin.zone,start:360,end:720,
  startPlace:structuredClone(flight.toPlace),endPlace:structuredClone(flight.toPlace),visits:[],legs:[],preliminaryOptions:[]});
 journey.dayBindings.at(-1).stopId='origin';
 return value;
}

test('overnight return can end on the origin local date without a fabricated hotel or daily transfer',()=>{
 const value=overnightReturn(),before=structuredClone(value);
 assert.deepEqual(inspect(value),{issues:[],pending:[]});
 assert.deepEqual(value,before);
});

test('origin binding is not a substitute for a destination day or a mismatched return date',()=>{
 for(const change of [
  v=>{v.days.at(-1).city='Madrid'},
  v=>{v.days.at(-1).zone='Europe/Madrid'},
  v=>{v.days.at(-1).start=300},
  v=>{v.journey.dayBindings[0].stopId='origin'},
  v=>{v.journey.stops.at(-1).departureDate='2026-12-25'},
  v=>{v.journey.travelSegments.at(-1).toStopId='sevilla'}
 ]){
  const value=overnightReturn();change(value);
  assert.ok(has(inspect(value),'WHOLE_DAY_BINDING_INVALID'));
 }
 const value=overnightReturn(),flight=value.journey.travelSegments.at(-1);
 flight.arriveAt='2026-12-26T06:00:00+03:00';flight.durationMinutes=1800;
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_LOCAL_DATE_MISMATCH'));
});

test('origin-day exception cannot hide lodging, different anchors, a visit, unknown arrival or missing protected appointment',()=>{
 const lodging=overnightReturn();lodging.journey.dayBindings.at(-1).lodgingGroupId='m1';
 assert.ok(has(inspect(lodging),'WHOLE_DAY_LODGING_BINDING_INVALID'));
 for(const change of [
  v=>{v.days.at(-1).endPlace.name='Home'},
  v=>{v.days.at(-1).startPlace.address='Different address'},
  v=>{const visit=structuredClone(v.days[0].visits[0]);visit.id='return-visit';visit.start=480;visit.durationMinutes=30;v.days.at(-1).visits.push(visit)},
  v=>{v.journey.travelSegments.at(-1).arriveAt=null}
 ]){
  const value=overnightReturn();change(value);
  assert.ok(inspect(value).pending.some(d=>d.code==='LEG_MISSING'&&d.dayId==='d4'));
 }
 const protectedDay=overnightReturn(),day=protectedDay.days.at(-1);
 const appointment={id:'protected-return',date:day.date,zone:day.zone,title:'Appointment',place:'Clinic',start:600,durationMinutes:30};
 assert.ok(has(inspect(protectedDay,[appointment]),'PROTECTED_MISSING'));
});

test('a known arrival or departure inside a visit cannot hide behind unknown main transport duration',()=>{
 for(const [segmentIndex,field,at] of [
  [0,'arriveAt','2026-12-22T15:00:00+01:00'],
  [2,'departAt','2026-12-25T10:00:00+01:00']
 ]){
  const value=fixture(),segment=value.journey.travelSegments[segmentIndex];
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,[field]:at});
  const before=structuredClone(value),result=inspect(value);
  assert.ok(has(result,'WHOLE_VISIT_TRANSPORT_OVERLAP'));
  assert.ok(result.pending.some(d=>d.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
  assert.deepEqual(value,before);
 }
});

test('a single known endpoint of major transport inside a daily transfer is reviewed',()=>{
 const value=fixture(),flight=value.journey.travelSegments[0];
 Object.assign(flight,{departAt:null,arriveAt:'2026-12-22T13:30:00+01:00',durationMinutes:null});
 const before=structuredClone(value),result=inspect(value);
 assert.ok(has(result,'WHOLE_DAILY_TRANSPORT_OVERLAP'));
 assert.equal(has(result,'WHOLE_VISIT_TRANSPORT_OVERLAP'),false);
 assert.deepEqual(value,before);
});

test('known daily transfer endpoints inside a complete major journey interval are reviewed',()=>{
 for(const field of ['departAt','arriveAt']){
  const value=fixture(),day=value.days[2],leg=day.legs[0];
  day.start=600;
  Object.assign(leg,{departAt:null,arriveAt:null,durationMinutes:null,[field]:'2026-12-24T10:30:00+01:00'});
  const before=structuredClone(value),result=inspect(value);
  assert.ok(has(result,'WHOLE_DAILY_TRANSPORT_OVERLAP'));
  assert.ok(result.pending.some(d=>d.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'));
  assert.deepEqual(value,before);
 }
});

test('an exact shared endpoint can reverse a local transfer without overlapping the visit',()=>{
 for(const [segmentIndex,field,at,dayId,subjectId] of [
  [0,'arriveAt','2026-12-22T14:00:00+01:00','d1','d1-l1'],
  [2,'departAt','2026-12-25T10:30:00+01:00','d4','d4-l2']
 ]){
  const value=fixture(),segment=value.journey.travelSegments[segmentIndex];
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,[field]:at});
  const result=inspect(value);
  // The visit touches the flight correctly, but its transfer is entirely
  // before the inbound arrival or entirely after the outbound departure.
  assert.deepEqual(result.issues,[{code:'WHOLE_TRANSPORT_ORDER_CONFLICT',dayId,subjectId}]);
  assert.ok(result.pending.some(d=>d.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
 }
});

test('a transfer can start at arrival or end at departure even with partial transport timing',()=>{
 const value=fixture(),[flight,train,back]=value.journey.travelSegments;
 Object.assign(flight,{departAt:null,arriveAt:'2026-12-22T12:00:00Z',durationMinutes:null});
 Object.assign(train,{departAt:null,arriveAt:null,durationMinutes:null});
 Object.assign(back,{departAt:'2026-12-25T12:00:00+01:00',arriveAt:null,durationMinutes:null});
 const before=structuredClone(value),result=inspect(value);
 assert.deepEqual(result.issues,[]);
 assert.equal(result.pending.filter(d=>d.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN').length,3);
 assert.deepEqual(value,before);
});

test('only known occupied times constrain the stay, not unused hours in a day window',()=>{
 const value=fixture();
 value.days[0].start=0;
 value.days.at(-1).end=1440;
 assert.deepEqual(inspect(value),{issues:[],pending:[]});
});

function excursion(){
 const value=fixture(),{journey,days}=value;
 const [base,away]=journey.stops,[,train,flight]=journey.travelSegments;
 base.departureDate=away.departureDate;
 away.departureDate=away.arrivalDate;
 flight.fromStopId=base.id;
 journey.travelSegments.splice(2,0,{...train,id:'back-to-base',fromStopId:away.id,toStopId:base.id,
  fromPlace:train.toPlace,toPlace:train.fromPlace,departAt:'2026-12-24T18:00:00+01:00',arriveAt:'2026-12-24T21:00:00+01:00'});
 journey.lodging.pop();
 journey.lodging[0].nights.push(away.arrivalDate);
 journey.dayBindings[2].lodgingGroupId=journey.lodging[0].id;
 journey.dayBindings[3].stopId=base.id;
 days[3].city=base.city;
 return value;
}

test('a same-day round trip can return to its overnight base without changing the candidate',()=>{
 const value=excursion(),before=structuredClone(value);
 assert.deepEqual(inspect(value),{issues:[],pending:[]});
 assert.deepEqual(value,before);
 for(const segment of value.journey.travelSegments.slice(1,3)){
  segment.departAt=null;segment.arriveAt=null;segment.durationMinutes=null;
 }
 const unknown=structuredClone(value),result=inspect(value);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(result.pending.map(p=>[p.code,p.subjectId]),
  value.journey.travelSegments.slice(1,3).map(s=>['WHOLE_TRANSPORT_TIMING_UNKNOWN',s.id]));
 assert.deepEqual(value,unknown);
});

test('missing or misdirected return cannot justify a night in another city',()=>{
 for(const change of [j=>j.travelSegments.splice(2,1),j=>{j.travelSegments[2].toStopId='origin'},
  j=>{j.travelSegments[2].role='return'},j=>{j.travelSegments[3].fromStopId='sevilla'}]){
  const value=excursion();change(value.journey);
  const result=inspect(value);
  assert.ok(has(result,'WHOLE_DAY_LODGING_BINDING_INVALID'));
  assert.ok(has(result,'WHOLE_TRANSPORT_CHAIN_MISMATCH'));
 }
});

test('known excursion endpoints must match the day and bracket local activities',()=>{
 const value=excursion(),back=value.journey.travelSegments[2];
 back.arriveAt=null;back.durationMinutes=null;
 back.departAt='2026-12-24T11:30:00+01:00';
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_ORDER_CONFLICT'));
 back.departAt='2026-12-25T01:00:00+01:00';
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_LOCAL_DATE_MISMATCH'));
 back.departAt=null;back.arriveAt='2026-12-24T11:30:00+01:00';
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_ORDER_CONFLICT'));
});

function viaLodging(){
 const value=excursion(),day=value.days[0],first=day.legs[0];
 const second={...first,id:'hotel-to-plaza',fromId:'m1-a',departAt:'2026-12-22T13:40:00+01:00',durationMinutes:20};
 Object.assign(first,{toId:'m1-a',arriveAt:'2026-12-22T13:30:00+01:00',durationMinutes:30});
 day.legs.splice(1,0,second);
 return value;
}

test('two ordered legs through the selected hotel preserve the original legs and all visits',()=>{
 const value=viaLodging(),before=structuredClone(value);
 assert.deepEqual(inspect(value),{issues:[],pending:[]});
 assert.deepEqual(value,before);
 const [a,b]=value.days[0].legs;
 b.departAt='2026-12-22T13:25:00+01:00';b.durationMinutes=35;
 assert.ok(has(inspect(value),'LEG_WINDOW_CONFLICT'));
 a.arriveAt=null;
 const partial=inspect(value);
 assert.ok(has(partial,'LEG_WINDOW_CONFLICT'));
 assert.ok(!has(partial,'LEG_ADJACENCY_REVIEW'));
 assert.ok(partial.pending.some(p=>p.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'&&p.subjectId===a.id));
});

test('unknown, unselected or ambiguous hotel references and disconnected legs still need review',()=>{
 for(const change of [v=>{v.journey.lodging[0].chosenOptionId='m1-b'},
  v=>{v.days[0].legs[1].fromId='other'},v=>{v.days[0].legs[1].id='m1-a'},
  v=>{v.days[0].legs.splice(1,1)},v=>{v.days[0].legs.reverse()}]){
  const value=viaLodging();change(value);
  const result=inspect(value);
  assert.ok(has(result,'LEG_ADJACENCY_REVIEW'));
  assert.ok(result.pending.some(p=>p.code==='LEG_MISSING'));
 }
});

test('CAL-03 combined structure leaves both trains pending and rejects an impossible duration',()=>{
 const value=viaLodging();
 for(const train of value.journey.travelSegments.slice(1,3)){
  Object.assign(train,{departAt:null,arriveAt:null,durationMinutes:null});
 }
 const before=structuredClone(value),result=inspect(value);
 assert.deepEqual(result.issues,[]);
 assert.deepEqual(result.pending.map(item=>item.code),['WHOLE_TRANSPORT_TIMING_UNKNOWN','WHOLE_TRANSPORT_TIMING_UNKNOWN']);
 assert.deepEqual(value,before);
 const back=value.journey.travelSegments[2];
 back.durationMinutes=600;
 assert.ok(has(inspect(value),'WHOLE_TRANSPORT_ORDER_CONFLICT'));
});
