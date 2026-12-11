import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectReferenceSchedule} from '../server/reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from '../server/reference-plan-protected-diagnostics.mjs';

const place={name:'Fixture museum'};
const visit={id:'v1',title:'Fixture visit',place,kind:'protected',protectedActivityId:'owned-1',start:600,durationMinutes:60};
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',start:540,end:720,visits:[visit],
 legs:[
  {id:'l1',fromId:'d1:start',toId:'v1',departAt:'2026-12-22T09:00:00+01:00',arriveAt:'2026-12-22T09:45:00+01:00',durationMinutes:45},
  {id:'l2',fromId:'v1',toId:'d1:end',departAt:'2026-12-22T11:00:00+01:00',arriveAt:'2026-12-22T11:30:00+01:00',durationMinutes:30}
 ],preliminaryOptions:[]};
const plan={days:[day]};
const appointment={id:'owned-1',date:day.date,zone:day.zone,title:visit.title,place:place.name,start:600,durationMinutes:60};
const withDay=patch=>({days:[{...day,...patch}]});
const codes=issues=>issues.map(x=>x.code);

test('model plan is inspected without moving visits or rewriting legs',()=>{
 const input=structuredClone(plan);
 assert.deepEqual(inspectReferenceSchedule(input),[]);
 assert.deepEqual(inspectReferenceProtected(input,[appointment]),[]);
 assert.deepEqual(input,plan);
});
test('invalid local date or zone is reported without throwing or rescheduling',()=>{
 for(const patch of [{date:'2026-02-30'},{zone:'No/SuchZone'},{end:1441}]){
  assert.deepEqual(codes(inspectReferenceSchedule(withDay(patch))),['DAY_TIME_REPRESENTATION_REVIEW']);
 }
});
test('visit overlaps and out-of-day visits are diagnosed',()=>{
 const second={...visit,id:'v2',start:630,durationMinutes:120};
 const issues=codes(inspectReferenceSchedule(withDay({visits:[visit,second]})));
 assert.ok(issues.includes('VISIT_ORDER_OR_OVERLAP'));
 assert.ok(issues.includes('VISIT_OUTSIDE_DAY'));
});
test('leg arithmetic is checked with offsets rather than wall-clock subtraction',()=>{
 const [first,last]=day.legs;
 const crossOffset={...first,arriveAt:'2026-12-22T10:45:00+02:00'};
 assert.deepEqual(inspectReferenceSchedule(withDay({legs:[crossOffset,last]})),[]);
 const bad={...crossOffset,durationMinutes:105};
 assert.ok(codes(inspectReferenceSchedule(withDay({legs:[bad,last]}))).includes('LEG_TIME_ARITHMETIC'));
});
test('night travel exceeding the one-day representation is reviewable, not silently moved',()=>{
 const [first,last]=day.legs;
 const night={...last,arriveAt:'2026-12-23T01:00:00+01:00',durationMinutes:840};
 assert.ok(codes(inspectReferenceSchedule(withDay({legs:[first,night]}))).includes('LEG_DAY_REPRESENTATION_REVIEW'));
});
test('missing, duplicate and out-of-window transitions are reported',()=>{
 const [first,last]=day.legs;
 assert.ok(codes(inspectReferenceSchedule(withDay({legs:[last]}))).includes('LEG_MISSING'));
 assert.ok(codes(inspectReferenceSchedule(withDay({legs:[first,first,last]}))).includes('LEG_ADJACENCY_REVIEW'));
 const late={...first,arriveAt:'2026-12-22T10:15:00+01:00',durationMinutes:75};
 assert.ok(codes(inspectReferenceSchedule(withDay({legs:[late,last]}))).includes('LEG_WINDOW_CONFLICT'));
});
test('protected visits cannot be moved, shortened, renamed or moved to another venue',()=>{
 for(const patch of [{start:601},{durationMinutes:30},{title:'Changed'},{place:{name:'Other'}}]){
  const changed=withDay({visits:[{...visit,...patch}]});
  assert.deepEqual(codes(inspectReferenceProtected(changed,[appointment])),['PROTECTED_CONFLICT']);
 }
 assert.deepEqual(codes(inspectReferenceProtected(withDay({date:'2026-12-23'}),[appointment])),['PROTECTED_CONFLICT']);
});
test('omitted, fabricated and duplicate protected appointments are detected',()=>{
 assert.deepEqual(codes(inspectReferenceProtected(withDay({visits:[]}),[appointment])),['PROTECTED_MISSING']);
 assert.deepEqual(codes(inspectReferenceProtected(plan,[])),['PROTECTED_CONFLICT']);
 assert.deepEqual(codes(inspectReferenceProtected(withDay({visits:[visit,visit]}),[appointment])),['PROTECTED_CONFLICT']);
 assert.throws(()=>inspectReferenceProtected(plan),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
});
