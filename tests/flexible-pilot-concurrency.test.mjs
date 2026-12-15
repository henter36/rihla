// Regression proof for the isolated public pilot's one-dispatch invariant.
// Uses the real review factory, real usage ledger and HTTP; no provider network.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createFlexiblePilotReviewFixture} from '../server/flexible-pilot-review-fixture.mjs';
import client from '../mobile/ui/unified-fixture-client.cjs';
import source from '../mobile/ui/api-source.cjs';

const request=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')).request;

test('simultaneous starts and saves on the review host preserve a single attempt and trip',async t=>{
 const host=createFlexiblePilotReviewFixture();
 const base=await host.listen();
 t.after(()=>new Promise(resolve=>host.server.close(resolve)));
 const api=client.fixtureApi(source.createApiSource({base,token:host.token}));
 assert.equal(host.calls(),0);
 const outcomes=await Promise.all(Array.from({length:6},()=>api.start(request)));
 const ready=await api.recover(request);
 assert.equal(ready.status,'draft_ready');
 for(const outcome of outcomes){
  if(outcome.status==='draft_ready'){assert.deepEqual(outcome,ready)}
  else{assert.equal(outcome.status,'unknown_outcome')}
 }
 assert.equal(host.calls(),1);
 const view=client.attemptView(ready,request.requestId);
 assert.equal(view.kind,'plan');
 const saves=await Promise.all(Array.from({length:4},()=>api.save(view.save)));
 for(const saved of saves){assert.deepEqual(saved,saves[0])}
 assert.deepEqual(await api.read(saves[0].id),saves[0]);
 assert.equal((await api.list()).trips.length,1);
 assert.equal((await api.recover(request)).status,'saved');
 await assert.rejects(api.start({...request,requestId:randomUUID()}),{status:409});
 assert.equal(host.calls(),1);
});

test('all pilot operations reject missing or wrong session token before any dispatch',async t=>{
 const host=createFlexiblePilotReviewFixture();
 const base=await host.listen();
 t.after(()=>new Promise(resolve=>host.server.close(resolve)));
 const operations=[
  ['POST','/unified-trip-fixture/requests'],
  ['POST','/unified-trip-fixture/recover'],
  ['POST','/unified-trip-fixture/save'],
  ['GET','/unified-trip-fixture/trips'],
  ['GET','/unified-trip-fixture/trips/'+randomUUID()]
 ];
 for(const token of [null,'invalid-review-token']){
  for(const [method,path] of operations){
   const headers={'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})};
   const response=await fetch(base+path,{method,headers,...(method==='POST'?{body:JSON.stringify(request)}:{})});
   assert.equal(response.status,401);
   assert.deepEqual(await response.json(),{error:'SESSION_NOT_LIVE'});
  }
 }
 assert.equal(host.calls(),0);
 const api=client.fixtureApi(source.createApiSource({base,token:host.token}));
 assert.deepEqual((await api.list()).trips,[]);
 assert.equal(host.calls(),0);
});
