import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {flexibleVisit,previewVisit} from '../mobile/ui/visit-window.cjs';

const example=new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url);
const saved=JSON.parse(readFileSync(example,'utf8')).saved;
function sample(){
  const day=structuredClone(saved.journey.referencePlan.days[1]);
  const visit=day.visits[0];
  visit.durationMinutes=30;
  const fixed={...visit,id:'museum',title:'المتحف',kind:'protected',start:690,protectedActivityId:'ticket'};
  day.visits.push(fixed);
  day.legs[1].toId=fixed.id;
  day.legs[1].durationMinutes=30;
  return day;
}

test('whole day uses both adjacent durations and keeps the original trip intact',()=>{
  const day=structuredClone(saved.journey.referencePlan.days[2]);
  day.end+=60; // One hour of slack beyond the original exact fit.
  const before=structuredClone(day);
  const id=day.visits[0].id;
  assert.match(previewVisit(day,id,'12:59').error,/أبكر/);
  assert.equal(previewVisit(day,id,'13:15').gap,45);
  assert.equal(previewVisit(day,id,'14:00').gap,0);
  assert.match(previewVisit(day,id,'14:01').error,/ستتأخر/);
  assert.deepEqual(day,before);
});

test('a visit ending before the protected appointment can still arrive late',()=>{
  const day=sample();
  const id=day.visits[0].id;
  assert.equal(previewVisit(day,id,'10:30').gap,0);
  assert.match(previewVisit(day,id,'10:45').error,/المتحف/);
  assert.equal(flexibleVisit(day,'museum'),null);
  assert.ok(previewVisit(day,'museum','09:00').error);
});

test('missing, ambiguous and unverified transfers never imply zero minutes',()=>{
  const day=sample();
  const id=day.visits[0].id;
  const leg=day.legs.pop();
  assert.ok(previewVisit(day,id,'10:15').error);
  day.legs.push({...leg,status:'unverified'});
  assert.ok(previewVisit(day,id,'10:15').error);
  day.legs.push(leg);
  assert.ok(previewVisit(day,id,'10:15').error);
  day.legs=[day.legs[0],{...leg,durationMinutes:0}];
  assert.equal(previewVisit(day,id,'10:45').gap,15);
});

test('recheck the current visit, opening hours and protection with each selection',()=>{
  const day=sample();
  const v=day.visits[0];
  for(const value of ['24:00','10:60','10:00',''])assert.ok(previewVisit(day,v.id,value).error);
  v.openingEnd=640;
  assert.equal(previewVisit(day,v.id,'10:15').outsideHours,true);
  v.protectedActivityId='fixed';
  assert.equal(flexibleVisit(day,v.id),null);
  v.protectedActivityId=null;
  v.bookingId='booking';
  assert.equal(flexibleVisit(day,v.id),null);
  assert.equal(flexibleVisit(undefined,v.id),null);
});
