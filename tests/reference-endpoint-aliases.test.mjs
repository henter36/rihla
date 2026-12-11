import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeReferenceEndpoints} from '../server/reference-endpoint-aliases.mjs';
import {inspectReferenceSchedule} from '../server/reference-plan-schedule-diagnostics.mjs';

// Synthetic reconstruction of the boundary mismatch documented in #483,
// not a copy of the private raw pilot response.
const visit=(id,start,durationMinutes)=>({id,start,durationMinutes});
const leg=(id,fromId,toId,depart,arrive,durationMinutes)=>({id,fromId,toId,mode:'walk',
 departAt:'2026-12-22T'+depart+':00+01:00',arriveAt:'2026-12-22T'+arrive+':00+01:00',durationMinutes});
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',start:540,end:1140,
 visits:[visit('v1',570,150),visit('v2',810,135),visit('v3',970,145)],
 legs:[leg('l1','start','v1','09:00','09:30',30),leg('l2','v1','v2','12:00','13:30',90),
  leg('l3','v2','v3','15:45','16:10',25),leg('l4','v3','end','18:35','19:00',25)],
 preliminaryOptions:[]};
const plan={days:[day]};

test('Madrid boundary regression: four diagnostics become zero without changing the schedule',()=>{
 const original=structuredClone(plan);
 assert.equal(inspectReferenceSchedule(plan).length,4);
 const {plan:normalized,changes}=normalizeReferenceEndpoints(plan);
 assert.equal(changes.length,2);
 assert.deepEqual(inspectReferenceSchedule(normalized),[]);
 const expected=structuredClone(plan);
 expected.days[0].legs[0].fromId='d1:start';
 expected.days[0].legs[3].toId='d1:end';
 assert.deepEqual(normalized,expected);
 assert.deepEqual(plan,original);
 assert.deepEqual(normalizeReferenceEndpoints(normalized),{plan:normalized,changes:[]});
});
test('ambiguous aliases and non-boundary links are not silently rewritten',()=>{
 const changed=structuredClone(plan);
 changed.days[0].visits[0].id='start';
 changed.days[0].legs[0].toId='start';
 const result=normalizeReferenceEndpoints(changed);
 assert.equal(result.plan.days[0].legs[0].fromId,'start');
 const duplicate=structuredClone(plan);
 duplicate.days[0].legs.push({...day.legs[0],id:'duplicate'});
 assert.equal(normalizeReferenceEndpoints(duplicate).plan.days[0].legs[0].fromId,'start');
 const wrong=structuredClone(plan);
 wrong.days[0].legs[0].toId='v2';
 assert.equal(normalizeReferenceEndpoints(wrong).plan.days[0].legs[0].fromId,'start');
});
test('empty-visit day retains its single transition and both aliases',()=>{
 const empty={...day,visits:[],legs:[leg('l1','start','end','09:00','19:00',600)]};
 const {plan:normalized,changes}=normalizeReferenceEndpoints({days:[empty]});
 assert.equal(changes.length,1);
 assert.equal(normalized.days[0].legs[0].fromId,'d1:start');
 assert.equal(normalized.days[0].legs[0].toId,'d1:end');
 assert.deepEqual(inspectReferenceSchedule(normalized),[]);
});
