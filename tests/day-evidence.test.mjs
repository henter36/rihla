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

test('not_required needs exact independently approved organizer policy, never free entry alone',()=>{
 const trip={id:'reviewed-policy',revision:1,days:[d],routes:[]},now=Date.parse('2027-01-02T08:00:00Z');
 const record={tripId:trip.id,revision:1,dayId:d.id,date:d.date,activityId:'a',title:'Museum',place:'Museum',start:600,duration:30,policy:'not_required',authority:'organizer_confirmed',url:'https://example.org/museum',dossierRef:'dossier-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',reviewer:'editor',approver:'approver',reviewedAt:new Date(now-3600000).toISOString(),expiresAt:new Date(now+86400000*2).toISOString()};
 const model=projectTrip(trip,{reviewedBookingPolicies:[record],now});
 const visit=model.days[0].items.find(i=>i.activityId==='a');
 assert.equal(visit.bookingState,'not_required');assert.equal(visit.verifiedAt,record.reviewedAt);
 assert.equal(model.sources.find(s=>s.id===visit.sourceRefs[0]).field,'bookingRequirement');
 assert.equal(model.days[0].items.find(i=>i.activityId==='b').bookingState,'confirmed');
 assert.equal(visit.availabilityConfirmed,false);assertSchema('TripModel',model);
 assert.ok(!JSON.stringify(model).includes(record.dossierRef));
 const variants=[[],[{...record,revision:2}],[{...record,place:'Other'}],[{...record,date:'2027-01-04'}],[{...record,start:601}],[{...record,approver:'editor'}],[{...record,expiresAt:new Date(now).toISOString()}],[{...record,authority:'not_established'}],[record,{...record,policy:'required'}]];
 for(const rows of variants){
  const projected=projectTrip(trip,{reviewedBookingPolicies:rows,now});
  assert.equal(projected.days[0].items.find(i=>i.activityId==='a').bookingState,'unknown');
 }
 assert.equal(projectTrip(trip,{evidenceRecords:[{id:'a',name:'Museum',place:'Museum',fields:[{url:'https://example.org/museum',field:'reportedPrice',value:{freeEntry:true}}]}]}).days[0].items.find(i=>i.activityId==='a').bookingState,'unknown');
});
