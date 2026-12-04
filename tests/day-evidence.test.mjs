import test from 'node:test';
import assert from 'node:assert/strict';
import {projectTrip} from '../server/trip-model.mjs';
import {assertSchema} from './contract-response-check.mjs';
const d={id:'d1',date:'2027-01-03',zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'a',title:'Museum',place:'Museum',start:600,duration:30},{id:'b',title:'Train',place:'Station',start:720,duration:30,fixed:true,bookingKey:'["test","ref"]',bookingEvidence:'user'}]};
test('booking confirmation and unknown visits remain distinct; route is estimate only',()=>{
  const trip={id:'day-evidence',revision:1,days:[d],routes:[{from:'Base',to:'Museum',mode:'walk',minutes:15,evidence:'verified'}]};
  const model=projectTrip(trip),day=model.days[0],a=day.items.find(i=>i.activityId==='a'),b=day.items.find(i=>i.activityId==='b');
  assert.equal(a.bookingState,'unknown');
  assert.equal(b.bookingState,'confirmed');
  assert.equal(b.availabilityConfirmed,false);
  assert.deepEqual(a.sourceRefs,[]);
  assert.equal(a.verifiedAt,null);
  const first=day.items.find(i=>i.kind==='transition');
  assert.equal(first.minutes,15);assert.equal(first.evidence,'estimate');assert.equal(first.verified,false);
  assert.ok(day.items.some(i=>i.kind==='transition'&&i.evidence==='none'&&i.minutes===null));
  assert.equal(day.feasibility.score,null);
  assert.ok(day.feasibility.reasons.some(r=>r.code==='CURRENT_ROUTE_EVIDENCE_MISSING'));
  assertSchema('TripModel',model);
});
test('structural conflict is reported without inventing a feasibility score',()=>{
  const day=structuredClone(d);day.activities[1].start=610;
  const model=projectTrip({id:'conflict',revision:1,days:[day],routes:[]});
  assert.equal(model.days[0].feasibility.score,null);
  assert.ok(model.days[0].feasibility.reasons.some(r=>r.code==='OVERLAP'));
});
