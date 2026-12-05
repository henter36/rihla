import test from 'node:test';
import assert from 'node:assert/strict';
import {projectTrip} from '../server/trip-model.mjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {once} from 'node:events';
import {localInstant} from '../server/research-transport.mjs';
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

function routeFixture(trip,now){
 const model=projectTrip(trip);
 return model.days.flatMap(day=>day.items.filter(i=>i.kind==='transition').map(i=>({
  tripId:trip.id,revision:trip.revision,dayId:day.id,date:day.date,zone:day.zone,transitionId:i.id,from:i.from,to:i.to,mode:i.mode,
  departure:i.earliestDeparture,deadline:i.arrivalDeadline,departureTime:localInstant(day.date,i.earliestDeparture,day.zone),
  minutes:10,arrival:i.earliestDeparture+15,walkMeters:100,evidence:'provider',checkedAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString()
 })));
}
test('all route observations must match the current revision, mode, slot and freshness; score needs a walking budget',()=>{
 const trip={id:'routes',revision:1,days:[d],routes:[]},now=Date.parse('2027-01-02T08:00:00Z'),routeObservations=routeFixture(trip,now);
 const model=projectTrip(trip,{routeObservations,walkBudgetKm:1,now});
 assert.equal(model.days[0].feasibility.score,91);
 assert.ok(model.days[0].items.filter(i=>i.kind==='transition').every(i=>i.evidence==='provider'&&i.verified===false&&i.minutes===10));
 assertSchema('TripModel',model);
 assert.equal(projectTrip(trip,{routeObservations,now}).days[0].feasibility.score,null);
 assert.equal(projectTrip(trip,{routeObservations,walkBudgetKm:0.1,now}).days[0].feasibility.score,0);
 for(const records of [routeObservations.slice(1),routeObservations.map(r=>({...r,revision:2})),routeObservations.map(r=>({...r,mode:'car'})),[...routeObservations,routeObservations[0]]]){
  assert.equal(projectTrip(trip,{routeObservations:records,walkBudgetKm:1,now}).days[0].feasibility.score,null);
 }
 assert.equal(projectTrip(trip,{routeObservations,walkBudgetKm:1,now:now+600000}).days[0].feasibility.score,null);
 const blocked=routeObservations.map((r,i)=>i===0?{...r,arrival:r.deadline+1}:r);
 assert.equal(projectTrip(trip,{routeObservations:blocked,walkBudgetKm:1,now}).days[0].feasibility.score,0);
 assert.deepEqual(trip.routes,[]);
});
test('HTTP read uses only server-supplied review records and fresh route observations; no trip writes',async t=>{
 const trip={id:'day-evidence-http',revision:1,days:[d],routes:[]},now=Date.parse('2027-01-02T08:00:00Z'),store=openStore(':memory:'),token='synthetic-evidence-token';
 store.create(trip);
 const record={tripId:trip.id,revision:1,dayId:d.id,date:d.date,activityId:'a',title:'Museum',place:'Museum',start:600,duration:30,policy:'not_required',authority:'organizer_confirmed',url:'https://example.org/museum',dossierRef:'dossier-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',reviewer:'editor',approver:'approver',reviewedAt:new Date(now).toISOString(),expiresAt:new Date(now+86400000*2).toISOString()};
 const server=createServer({store,token,env:{},planningClock:()=>now,readReviewedBookingPolicies:()=>[record],readCurrentRouteEvidence:()=>({records:routeFixture(trip,now),walkBudgetKm:1}),fetcher:async()=>{throw Error('network disabled')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{await new Promise(r=>server.close(r));store.close()});
 const base='http://127.0.0.1:'+server.address().port+'/trips/'+trip.id+'/model';
 const response=await fetch(base,{headers:{Authorization:'Bearer '+token}});
 assert.equal(response.status,200);const result=await response.json();assertSchema('TripModel',result);
 assert.equal(result.days[0].items.find(i=>i.activityId==='a').bookingState,'not_required');
 assert.equal(result.days[0].feasibility.score,91);
 assert.deepEqual(store.get(trip.id),trip);
});

test('profile walking budget affects measured display only, without changing a saved trip',async t=>{
 const trip={id:'profile-walking-budget',revision:1,days:[d],routes:[]},now=Date.parse('2027-01-02T08:00:00Z'),store=openStore(':memory:'),token='synthetic-budget-token';
 store.create(trip);
 let override;
 const server=createServer({store,token,env:{},planningClock:()=>now,readCurrentRouteEvidence:()=>({records:routeFixture(trip,now),walkBudgetKm:override}),fetcher:async()=>{throw Error('network disabled')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{await new Promise(r=>server.close(r));store.close()});
 const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const req=async(path,method='GET',body)=>{
  const r=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(r.status,200);return r.json();
 };
 const score=async()=> (await req('/trips/'+trip.id+'/model')).days[0].feasibility.score;
 const initial=await req('/me/preferences');
 assert.equal(await score(),null);
 const updated=await req('/me/preferences','PUT',{...initial,maxWalkKm:1});
 assert.equal(await score(),91);
 const low=await req('/me/preferences','PUT',{...updated,maxWalkKm:0});
 assert.equal(await score(),0);
 override=1;assert.equal(await score(),91);
 override=undefined;
 await req('/me/preferences','PUT',{...low,maxWalkKm:null});
 assert.equal(await score(),null);
 assert.deepEqual(store.get(trip.id),trip);
});
