import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {placementCandidates,placementImpact,createPlacementOptions,PLACEMENT_LIMITS} from '../server/placement-options.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T00:00:00Z');
const day=(id,date)=>({id,date,zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',mode:'walk',start:540,end:1080,activities:[{id:'fixed-'+id,title:'Reservation',place:'Station',start:840,duration:60,fixed:true}]});
const trip={id:'trip-placement',revision:1,days:[day('a','2027-01-02'),day('b','2027-01-03')],routes:[]};
const input={baseRevision:1,candidate:{title:'Museum',place:'Museum venue',duration:60,openingWindows:trip.days.map(d=>({date:d.date,start:600,end:780}))}};
test('bounded preview preserves every existing visit and returns distinct days first',()=>{
 const original=structuredClone(trip),r=placementCandidates(trip,input,{now});
 assert.deepEqual(trip,original);assert.equal(r.response.options.length,2);
 assert.deepEqual(r.response.options.map(o=>o.dayId),['a','b']);
 for(const e of r.entries){
  assert.equal(e.proposal.requiresRouteReview,true);
  assert.deepEqual(e.option.impact,placementImpact(trip,e.proposal.next,e.option.dayId));
  assert.deepEqual(e.option.impact,{moved:[],removed:[],walkDeltaKm:null,feasibilityDelta:null});
  for(const d of trip.days)assert.deepEqual(e.proposal.next.days.find(x=>x.id===d.id).activities.filter(a=>a.fixed),d.activities);
 }
});
test('no guessed windows, no duplicate, no insertion when active or no gap',()=>{
 const unknown={...input,candidate:{...input.candidate,openingWindows:[]}};
 assert.equal(placementCandidates(trip,unknown,{now}).response.infeasible.code,'OPENING_WINDOWS_UNKNOWN');
 const duplicate={...input,candidate:{...input.candidate,title:'Reservation',place:'Station'}};
 assert.equal(placementCandidates(trip,duplicate,{now}).response.infeasible.code,'DUPLICATE_ACTIVITY');
 assert.equal(placementCandidates(trip,input,{now:Date.parse('2027-01-02T12:00:00Z')}).response.infeasible.code,'ACTIVE_OR_PAST_TRIP');
 const narrow={...input,candidate:{...input.candidate,openingWindows:[{date:'2027-01-02',start:825,end:900}]}};
 assert.equal(placementCandidates(trip,narrow,{now}).response.infeasible.code,'NO_SLOT_WITH_RESERVE');
});
test('option scope, expiry and revision checks fail closed before any proposal write',()=>{
 let clock=now;
 const service=createPlacementOptions({clock:()=>clock}),r=service.list(trip,input),id=r.options[0].optionId;
 const noWrite={get(){throw Error('should not read')},putProposal(){throw Error('should not write')}};
 assert.throws(()=>service.propose({...trip,id:'other'},id,{baseRevision:1},noWrite),{status:409});
 assert.throws(()=>service.propose({...trip,revision:2},id,{baseRevision:2},noWrite),{status:409});
 clock+=PLACEMENT_LIMITS.ttlMs;
 assert.throws(()=>service.propose(trip,id,{baseRevision:1},noWrite),{status:409});
});
test('HTTP creates exact proposal only; existing approval gate rejects direct approval',async t=>{
 const token='synthetic-placement-token',store=openStore(':memory:');store.create(trip);
 const server=createServer({store,env:{},token,planningClock:()=>now,fetcher:async()=>{throw Error('no paid request')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(r=>server.close(r));store.close()});
 const base='http://127.0.0.1:'+server.address().port+'/trips/'+trip.id;
 async function post(path,data,status=200){
  const r=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
  assert.equal(r.status,status,path);return r.json();
 }
 const preview=await post('/placement-options',input);
 assertCurrentResponse('listPlacementOptions',200,preview);
 const o=preview.options[0];assert.deepEqual(store.get(trip.id),trip);assert.equal(store.getProposal(o.optionId,trip.id),null);
 const p=await post('/placement-options/'+o.optionId+'/propose',{baseRevision:1},201);
 assertCurrentResponse('proposePlacement',201,p);
 assert.deepEqual(p.impact,o.impact);assert.deepEqual(placementImpact(trip,p.next,o.dayId),o.impact);
 assert.equal(p.requiresRouteReview,true);
 const repeat=await post('/placement-options/'+o.optionId+'/propose',{baseRevision:1},201);assert.equal(repeat.id,p.id);
 await post('/proposals/'+p.id+'/approve',{},409);
 assert.deepEqual(store.get(trip.id),trip);
});
