import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {journeyRows,wholePlan} from '../mobile/ui/whole-journey.cjs';
import {fromDraft,fromTripModel} from '../mobile/ui/reference-plan-view.cjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
function overnight(){
 const model=structuredClone(example.saved),j=model.journey;
 j.stops.at(-1).departureDate='2026-12-24';
 j.lodging.pop();
 j.dayBindings[2].lodgingGroupId=null;
 j.dayBindings[3].stopId='origin';
 Object.assign(j.travelSegments.at(-1),{departAt:'2026-12-24T22:00:00+01:00',arriveAt:'2026-12-25T06:00:00+03:00'});
 const day=j.referencePlan.days.at(-1);
 day.start=360;
 day.startPlace=structuredClone(j.travelSegments.at(-1).toPlace);
 day.endPlace=structuredClone(day.startPlace);
 Object.assign(day,{city:j.origin.city,zone:j.origin.zone,visits:[],legs:[]});
 return model;
}

test('overnight return keeps departure and local arrival on separate days in draft and saved views',()=>{
 const model=overnight(),before=structuredClone(model);
 const draft=fromDraft({...example.draft,journey:model.journey});
 const saved=fromTripModel(model);
 for(const view of [draft,saved]){
  assert.ok(view);
  const departure=journeyRows(view.journey,'d3');
  assert.equal(departure.filter(row=>row.title.includes('العودة')).length,1);
  const arrival=journeyRows(view.journey,'d4');
  assert.equal(arrival.length,1);
  assert.match(arrival[0].title,/الوصول إلى الرياض/);
  assert.match(arrival[0].lines[0],/06:00/);
  assert.match(arrival[0].lines[0],/تقديري/);
  assert.doesNotMatch(JSON.stringify(arrival),/المبيت|origin|2026-/);
 }
 assert.deepEqual(model,before);
});

test('origin cannot be used as a generic stop or conceal a stay or a conflicting return',()=>{
 for(const alter of [
  j=>j.dayBindings[1].stopId='origin',
  j=>j.dayBindings[3].lodgingGroupId='m1',
  j=>j.referencePlan.days[3].city='Madrid',
  j=>j.referencePlan.days[3].zone='Europe/Madrid',
  j=>j.travelSegments.at(-1).arriveAt='2026-12-24T23:30:00+03:00',
  j=>j.travelSegments.at(-1).departAt='2026-12-25T01:00:00+01:00',
  j=>j.travelSegments.at(-1).role='intercity',
  j=>j.stops.at(-1).departureDate='2026-12-25'
 ]){
  const model=overnight();
  alter(model.journey);
  assert.equal(wholePlan(model),null);
 }
 const j=example.saved.journey;
 assert.ok(wholePlan(example.saved));
 assert.equal(journeyRows(j,'d4').filter(row=>row.title.includes('العودة')).length,1);
});

test('UTC timestamps use Madrid departure and Riyadh arrival dates, never the browser calendar',()=>{
 const model=overnight(),j=model.journey,flight=j.travelSegments.at(-1);
 Object.assign(flight,{departAt:'2026-12-24T17:00:00Z',arriveAt:'2026-12-24T23:00:00Z'});
 assert.ok(wholePlan(model));
 const rows=id=>JSON.stringify(journeyRows(j,id));
 assert.match(rows('d3'),/18:00/);
 assert.match(rows('d4'),/02:00/);
 assert.doesNotMatch(rows('d4'),/23:00/);
 flight.arriveAt=null;
 assert.match(rows('d4'),/وقت الوصول غير محدد/);
 assert.doesNotMatch(rows('d4'),/02:00/);
});

test('transport labels distinguish a lone time and retain both dates across midnight',()=>{
 const {journey:j}=overnight(),flight=j.travelSegments.at(-1);
 const times=()=>journeyRows(j,'d3').find(row=>row.title.includes('العودة')).lines[0];
 assert.match(times(),/المغادرة 24 ديسمبر .*22:00.*\nالوصول 25 ديسمبر .*06:00/);
 const train=journeyRows(j,'d3').find(row=>row.title.includes('بين المدن')).lines[0];
 assert.equal(train.split('24 ديسمبر').length,2);
 assert.match(train,/المغادرة .*\nالوصول .*11:00/);
 flight.departAt=null;
 assert.match(times(),/الوصول 25 ديسمبر .*06:00/);
 assert.match(times(),/وقت المغادرة غير محدد/);
 assert.doesNotMatch(times(),/المغادرة 24 ديسمبر/);
 flight.departAt='2026-12-24T22:00:00+01:00';
 flight.arriveAt=null;
 assert.match(times(),/المغادرة 24 ديسمبر .*22:00/);
 assert.match(times(),/وقت الوصول غير محدد/);
 assert.doesNotMatch(times(),/الوصول 25 ديسمبر/);
});
