import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createServer} from '../server/index.mjs';
import {newTrip} from '../server/validate.mjs';
import {validateCoreTrip} from '../server/trip-model.mjs';
import {travelerReadModel} from '../server/traveler-read-model.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const before=Date.parse('2027-01-01T12:00:00Z'),during=Date.parse('2027-01-02T09:30:00Z'),after=Date.parse('2027-01-05T12:00:00Z');
const activity=(id,start,duration=30)=>({id,title:'Visit '+id,place:'Venue '+id,start,duration});
const day=(n,activities)=>({id:'d'+n,date:'2027-01-0'+(n+1),zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities});
const trip=id=>({id,revision:1,routes:[],days:[day(1,[activity('completed',570),{...activity('current',600,60),fixed:true},activity('next',720)]),day(2,[]),day(3,[activity('overlap-a',600,60),activity('overlap-b',630,60)])]});
test('shared projection distinguishes phases, actual completion, structural conflict and unknown evidence',()=>{
 const t=trip('trip_a');t.days[0].activities[0].completed=true;
 const snapshot=structuredClone(t),a=travelerReadModel(t,{now:before}),b=travelerReadModel(t,{now:during}),c=travelerReadModel(t,{now:after});
 assert.deepEqual(t,snapshot);assert.equal(a.summary.phase,'before');assert.equal(a.now.before.daysUntil,1);assert.equal(a.now.before.departure,null);
 assert.deepEqual(a.summary.stages,{plan:{done:2,total:3},book:{done:null,total:null},link:{done:null,total:null},manage:{done:1,total:5}});
 assert.equal(a.summary.destination,null);assert.equal(a.summary.travelers,null);assert.equal(a.summary.image,null);
 assert.equal(a.summary.actionCount,a.actions.items.length);assert.ok(a.actions.items.some(i=>i.kind==='fill_gap'&&i.target.dayId==='d2'));
 assert.ok(a.actions.items.some(i=>i.kind==='resolve_conflict'&&i.target.dayId==='d3'));
 assert.ok(a.actions.items.some(i=>i.kind==='review_route'&&i.target.dayId==='d1'));
 assert.ok(a.actions.items.every(i=>i.urgency===null));assert.ok(!a.actions.items.some(i=>i.kind==='book_activity'));
 assert.equal(b.summary.phase,'during');assert.equal(b.now.during.current.activityId,'current');assert.equal(b.now.during.next.activityId,'next');
 assert.equal(b.now.during.leaveAtMinute,null);assert.equal(b.now.during.routeEvidence,null);assert.equal(b.now.during.suggestion,null);
 assert.equal(c.summary.phase,'after');assert.equal(c.summary.actionCount,0);assert.equal(c.summary.stages.manage.done,1);
 assert.equal(c.now.before,undefined);assert.equal(c.now.during,undefined);
 const empty={id:'empty',revision:1,days:[],routes:[]};assert.equal(travelerReadModel(empty,{now:before}).summary.phase,'none');
});
test('local dates control phase and missing calendar day does not invent current activity',()=>{
 const t=trip('gap');t.days.splice(1,1);
 const r=travelerReadModel(t,{now:Date.parse('2027-01-03T12:00:00Z')});assert.equal(r.now.phase,'during');assert.equal(r.now.during,undefined);
 assertCurrentResponse('readNow',200,r.now);
 const local=trip('local');local.days=local.days.slice(0,1);
 assert.equal(travelerReadModel(local,{now:Date.parse('2027-01-01T23:30:00Z')}).now.phase,'during');
});
test('HTTP contract, revision consistency, no writes or provider calls, and isolated account reads',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-read-model-')),path=join(dir,'trips.sqlite');
 const a=openOwnedStore(path,{ownerId:'account_A'}),b=openOwnedStore(path,{ownerId:'account_B'});a.create(trip('trip_a'));b.create(trip('trip_b'));
 let now=before;
 const token='synthetic-traveler-read-token',make=store=>createServer({store,token,env:{},planningClock:()=>now,fetcher:async()=>{throw Error('network forbidden')}});
 const sa=make(a),sb=make(b);sa.listen(0,'127.0.0.1');sb.listen(0,'127.0.0.1');await Promise.all([once(sa,'listening'),once(sb,'listening')]);
 async function get(server,path,status=200,authorized=true){const r=await fetch('http://127.0.0.1:'+server.address().port+path,{headers:authorized?{Authorization:'Bearer '+token}:{}});assert.equal(r.status,status,path);return r.json()}
 try{
  const original=a.get('trip_a');
  for(const instant of [before,during,after]){
   now=instant;
   const l=await get(sa,'/me/trips'),actions=await get(sa,'/trips/trip_a/actions'),view=await get(sa,'/trips/trip_a/now');
   assertCurrentResponse('listTripSummaries',200,l);assertCurrentResponse('listTripActions',200,actions);assertCurrentResponse('readNow',200,view);
   assert.deepEqual(l.trips.map(x=>x.id),['trip_a']);assert.equal(l.trips[0].actionCount,actions.items.length);assert.equal(l.trips[0].phase,view.phase);
   assert.equal(actions.revision,view.revision);assert.equal(view.revision,l.trips[0].revision);
  }
  assert.deepEqual(a.get('trip_a'),original);
  assert.deepEqual((await get(sb,'/me/trips')).trips.map(x=>x.id),['trip_b']);
  await get(sb,'/trips/trip_a/actions',404);await get(sb,'/trips/trip_a/now',404);await get(sa,'/me/trips',401,false);
 }finally{await Promise.all([new Promise(r=>sa.close(r)),new Promise(r=>sb.close(r))]);a.close();b.close();rmSync(dir,{recursive:true,force:true})}
});

test('preparation groups reflect the time remaining and preserve all actions',()=>{
 const t=trip('preparation');
 for(const [days,group] of [[30,'before_trip'],[8,'before_trip'],[7,'this_week'],[4,'this_week'],[3,'three_days_before'],[1,'three_days_before']]){
  const now=Date.parse('2027-01-02T12:00:00Z')-days*86400000;
  const result=travelerReadModel(t,{now});
  assert.equal(result.now.before.daysUntil,days);
  assert.ok(result.now.before.checklist.length>0);
  assert.ok(result.now.before.checklist.every(i=>i.group===group));
  assert.deepEqual(result.now.before.checklist.map(i=>i.id),result.actions.items.map(i=>i.id));
  assertCurrentResponse('readNow',200,result.now);
 }
});
test('manual destination is explicit, optional and validated without guessing old data',()=>{
 const original=trip('manual'),input={days:original.days};
 assert.equal(travelerReadModel(newTrip(input,'manual')).summary.destination,null);
 const named=newTrip({...input,destination:'  Girona  '},'manual');
 assert.equal(named.destination,'Girona');
 assert.equal(travelerReadModel(named).summary.destination,'Girona');
 assert.throws(()=>newTrip({...input,destination:'  '},'manual'));
 assert.throws(()=>newTrip({...input,destination:'x'.repeat(201)},'manual'));
 assert.throws(()=>validateCoreTrip({...named,destination:123}),{code:'TRIP_DESTINATION_INVALID'});
});
