import test from 'node:test';
import assert from 'node:assert/strict';
import {geoManifest} from '../server/research-geo.mjs';
import {optimizeGeoRoutes,OPTIMIZATION_BUDGET} from '../server/research-geo-optimize.mjs';
const activity=(id,start,earliest=540,locked=false)=>({id,title:id,place:id,start,earliest,latest:1200,duration:30,fixed:locked});
const fixture=(activities,mode='walk')=>({input:{destination:'City'},result:{preview:{trip:{days:[{id:'d1',date:'2027-01-02',mode,start:540,end:1200,startPlace:'Station',endPlace:'Station',activities}]}}}});
const selection=m=>({fingerprint:m.fingerprint,places:Object.fromEntries(m.places.map(p=>[p.slot,{placeId:p.label,confirmed:true}]))});
function provider(matrix={},calls=[]){return async x=>{const k=x.originPlaceId+'>'+x.destinationPlaceId;calls.push(k);const minutes=matrix[k]??20;return {status:'provider_response',source:'Google Maps',durationMinutes:minutes,distanceMeters:minutes*50,retrievedAt:'2026-12-04T11:12:15Z'}}}
const run=(m,s,route)=>optimizeGeoRoutes(m,s,{route,env:{},fetcher:async()=>{throw Error('unexpected fetch')}});
test('Girona-style waiting is freed before departure with no new route requests',async()=>{
 const m=geoManifest(fixture([activity('Market',630,630)]));const calls=[];
 const r=await run(m,selection(m),provider({'Station>Market':14,'Market>Station':15},calls));
 const d=r.days[0];assert.equal(d.proposedDeparture,611);assert.equal(d.activities[0].proposedStart,630);assert.equal(d.freedBeforeDepartureMinutes,71);assert.equal(d.legs[0].arrival,630);assert.equal(r.routeRequestsAttempted,2);assert.equal(d.comparison.travelMinutesSaved,0);assert.equal(r.canApprove,false);
});
test('shorter adjacent order is proposed without dropping activities or mutating original',async()=>{
 const saved=fixture([activity('A',570),activity('B',630)]),before=JSON.stringify(saved);const m=geoManifest(saved),calls=[];
 const r=await run(m,selection(m),provider({'Station>A':30,'A>B':30,'B>Station':30,'Station>B':5,'B>A':5,'A>Station':5},calls));
 assert.deepEqual(r.days[0].proposedOrder,['B','A']);assert.equal(r.days[0].comparison.travelMinutesSaved,75);assert.equal(r.days[0].activities[0].originalStart,630);assert.equal(JSON.stringify(saved),before);assert.equal(r.routeRequestsAttempted,6);assert.equal(new Set(calls).size,calls.length);
});
test('fixed appointment is never crossed or changed',async()=>{
 const m=geoManifest(fixture([activity('A',570),activity('Fixed',660,660,true),activity('B',750)]));
 const r=await run(m,selection(m),provider());assert.deepEqual(r.days[0].proposedOrder,['A','Fixed','B']);assert.equal(r.days[0].activities[1].proposedStart,660);assert.equal(r.alternativesEvaluated,0);
});
test('infeasible shorter alternative is not accepted',async()=>{
 const a=activity('A',570);a.latest=610;const m=geoManifest(fixture([a,activity('B',660,660)]));
 const r=await run(m,selection(m),provider({'Station>A':20,'A>B':20,'B>Station':20,'Station>B':1,'B>A':1,'A>Station':1}));
 assert.deepEqual(r.days[0].proposedOrder,['A','B']);assert.equal(r.days[0].status,'tentative_optimized_preview');
});
test('missing selection and empty day stay blocked',async()=>{
 const m=geoManifest(fixture([activity('A',570),activity('B',630)]));const r=await run(m,m.selectionTemplate,provider());assert.equal(r.routeRequestsAttempted,0);assert.equal(r.alternativesEvaluated,0);assert.equal(r.days[0].status,'blocked');
 const empty=geoManifest(fixture([]));const e=await run(empty,selection(empty),provider());assert.equal(e.days[0].status,'blocked');assert.ok(e.days[0].issues.some(i=>i.code==='DAY_EMPTY'));
});
test('global request cap covers baseline and alternatives; never retries a failed leg',async()=>{
 const saved=fixture(Array.from({length:8},(_,i)=>activity('A'+i,540+i*40)));const m=geoManifest(saved),calls=[];
 const r=await run(m,selection(m),async x=>{const k=x.originPlaceId+'>'+x.destinationPlaceId;calls.push(k);if(k==='A1>A0')throw Object.assign(Error('no route'),{code:'NO_ROUTE'});return provider({},[])(x)});
 assert.ok(r.routeRequestsAttempted<=OPTIMIZATION_BUDGET.routeRequests);assert.equal(r.routeRequestsAttempted,calls.length);assert.equal(new Set(calls).size,calls.length);
});
test('transit remains blocked without walking fallback',async()=>{
 const m=geoManifest(fixture([activity('A',570)],'transit'));const r=await run(m,selection(m),provider());assert.equal(r.routeRequestsAttempted,0);assert.equal(r.days[0].status,'blocked');
});
