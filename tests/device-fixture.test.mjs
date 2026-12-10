import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {assertSchema} from './contract-response-check.mjs';
import {createFixtureServer,fixtureBinding,fixtureFetch,fixtureToken} from '../server/device-fixture.mjs';
import connection from '../mobile/dev-connection.cjs';
const {normalizeEndpoint}=connection;
test('fixture endpoint policy accepts only local simulator and private TLS addresses',()=>{
 for(const x of ['http://127.0.0.1:8788','http://10.0.2.2:8788','https://192.168.1.4:8788','https://172.16.0.1:8788'])assert.equal(normalizeEndpoint(x).fixture,true);
 assert.equal(normalizeEndpoint('http://127.0.0.1:8787').fixture,false);
 for(const x of ['https://example.org:8788','https://8.8.8.8:8788','http://192.168.1.4:8788','https://192.168.1.4:8788/a','https://user@192.168.1.4:8788','https://192.168.1.4:8788?x=1','https://172.32.0.1:8788','https://192.168.1.256:8788'])assert.throws(()=>normalizeEndpoint(x));
});
test('bind rejects wildcard, public address and private cleartext',()=>{
 assert.deepEqual(fixtureBinding('127.0.0.1'),{host:'127.0.0.1',secure:false});
 for(const host of ['0.0.0.0','::','8.8.8.8','192.168.1.4'])assert.throws(()=>fixtureBinding(host));
 assert.equal(fixtureBinding('192.168.1.4',{key:'x',cert:'y'}).secure,true);
 assert.throws(()=>createFixtureServer({token:'production-secret'}));
});
test('mock fetch rejects all real provider URLs except explicitly simulated route and places adapters',async()=>{
 await assert.rejects(fixtureFetch('https://api.openai.com/v1/responses',{method:'POST',body:'{}'}),{code:'FIXTURE_EXTERNAL_CALL_REJECTED'});
 await assert.rejects(fixtureFetch('https://example.org',{method:'GET'}),{code:'FIXTURE_EXTERNAL_CALL_REJECTED'});
 const r=await fixtureFetch('https://routes.googleapis.com/directions/v2:computeRoutes',{method:'POST',body:JSON.stringify({travelMode:'WALK'})});assert.equal((await r.json()).routes[0].duration,'300s');
});
test('fixture HTTP session authenticates, provides isolated synthetic data, blocks research and persists during reconnect',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port,headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  const get=path=>fetch(base+path,{headers}),post=(path,b)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(b)});
  const health=await (await get('/health')).json();assert.equal(health.fixture,true);assert.equal(health.openaiConfigured,false);
  assert.equal((await fetch(base+'/trips')).status,401);
  assert.equal((await post('/trips/fixture-trip/return-plan-preview',{baseRevision:1})).status,404);
  const trips=await (await get('/trips')).json();assert.equal(trips.length,1);assert.equal(trips[0].days.length,2);assert.equal(trips[0].days[0].activities[1].fixed,true);
  const r=await post('/places/preview',{query:'fixture'});assert.equal(r.status,200);assert.ok(JSON.stringify(await r.json()).includes('اصطناعي'));
  const route=await post('/routes/preview',{originPlaceId:'fixture-a',destinationPlaceId:'fixture-b',mode:'walk'});assert.equal(route.status,200);assert.equal((await route.json()).durationMinutes,5);
  assert.equal((await post('/research',{})).status,403);assert.equal((await post('/trips/fixture-trip/bookings',{})).status,403);
  const note=await post('/trips/fixture-trip/notes',{baseRevision:1,dayId:'d1',text:'Synthetic note'});assert.equal(note.status,201);
  const reopened=await (await get('/trips/fixture-trip/model')).json();assert.equal(reopened.revision,2);assert.ok(JSON.stringify(reopened).includes('Synthetic note'));
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
test('fresh fixture has a new token and clean data, no production database path',async()=>{
 const a=createFixtureServer(),b=createFixtureServer();assert.notEqual(a.token,b.token);assert.notEqual(fixtureToken(),fixtureToken());for(const f of [a,b]){f.server.listen(0,'127.0.0.1');await once(f.server,'listening');await new Promise(resolve=>f.server.close(resolve))}
});

test('opt-in device return uses synthetic saved lodging and home; the route is authenticated and read-only',async()=>{
 const f=createFixtureServer({returnPlanPreview:true});f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port,path='/trips/fixture-return-trip/return-plan-preview';
  const headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  const post=(body,auth=headers)=>fetch(base+path,{method:'POST',headers:auth,body:JSON.stringify(body)});
  const model=()=>fetch(base+'/trips/fixture-return-trip/model',{headers}).then(r=>r.json());
  const before=await model();
  assert.equal(before.revision,2);
  assert.equal((await post({baseRevision:2},{'Content-Type':'application/json'})).status,401);
  assert.equal((await post({baseRevision:2},{...headers,Authorization:'Bearer wrong'})).status,401);
  assert.equal((await post({baseRevision:1})).status,409);
  const ground=await post({baseRevision:2,mode:'taxi'});
  assert.equal(ground.status,200);
  const result=await ground.json();
  assertSchema('ReturnPlanPreview',result);
  assert.equal(result.status,'ready_estimate');
  assert.equal(result.origin.placeId,'fixture-last-hotel');
  assert.equal(result.destination.placeId,'fixture-home-city');
  assert.equal(result.options[0].source,'Synthetic fixture');
  const transit=await post({baseRevision:2,returnKind:'ground',mode:'transit'});
  assert.equal(transit.status,200);
  const scheduled=await transit.json();assertSchema('ReturnPlanPreview',scheduled);
  assert.equal(scheduled.status,'ready_estimate');
  assert.equal(scheduled.options[0].mode,'transit');
  assert.equal(scheduled.options[0].durationMinutes,40);
  assert.equal(scheduled.options[0].transit.boardings[0].departureStop,'محطة اختبار أ');
  const car=await post({baseRevision:2,mode:'car'});
  assert.equal(car.status,200);assert.equal((await car.json()).status,'route_unavailable');
  const day=result.zone==='Europe/Madrid'?before.days.at(-1).date:null;
  assert.ok(day);
  const air=await post({baseRevision:2,mode:'taxi',manualDeparture:{airport:'MAD',departureAt:day+'T22:00:00Z',zone:'Europe/Madrid'}});
  assert.equal(air.status,200);
  const flight=await air.json();
  assertSchema('ReturnPlanPreview',flight);
  assert.equal(flight.status,'ready_estimate');
  assert.equal(flight.destination.placeId,'fixture-airport-mad');
  assert.equal(flight.flight.evidence,'traveler_reported');
  const scheduledFlight=await post({baseRevision:2,mode:'transit',manualDeparture:{airport:'MAD',departureAt:day+'T22:00:00Z',zone:'Europe/Madrid'}});
  assert.equal(scheduledFlight.status,200);
  const flightTransit=await scheduledFlight.json();assertSchema('ReturnPlanPreview',flightTransit);
  assert.equal(flightTransit.status,'ready_estimate');
  assert.equal(flightTransit.options[0].durationMinutes,30);
  assert.ok(Date.parse(flightTransit.options[0].estimatedArrivalAt)<Date.parse(flightTransit.recommendedAirportArrivalAt));
  assert.deepEqual(await model(),before);
  assert.equal((await post({baseRevision:2,ownerId:'other'})).status,400);
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});

test('device return accepts explicit alternate endpoints and reports unresolved places without a stale estimate',async()=>{
 const f=createFixtureServer({returnPlanPreview:true});f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port,path='/trips/fixture-return-trip/return-plan-preview';
  const headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  const post=async body=>{
   const response=await fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)});
   assert.equal(response.status,200);
   const result=await response.json();assertSchema('ReturnPlanPreview',result);return result;
  };
  const model=()=>fetch(base+'/trips/fixture-return-trip/model',{headers}).then(r=>r.json());
  const before=await model();
  const input={baseRevision:before.revision,returnKind:'ground',mode:'walk',origin:{kind:'selected_place',placeId:'fixture-alternate-origin'},destination:{kind:'selected_place',placeId:'fixture-alternate-destination'}};
  const result=await post(input);
  assert.equal(result.status,'ready_estimate');
  assert.equal(result.origin.placeId,'fixture-alternate-origin');
  assert.equal(result.destination.placeId,'fixture-alternate-destination');
  assert.deepEqual(result.options.map(x=>x.mode),['walk']);
  for(const [key,status] of [['origin','needs_origin'],['destination','needs_destination']]){
   const missing=await post({...input,[key]:{kind:'selected_place',placeId:'unknown-place'}});
   assert.equal(missing.status,status);
   assert.equal(missing.leaveAt,null);
   assert.deepEqual(missing.options,[]);
  }
  assert.deepEqual(await model(),before);
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
