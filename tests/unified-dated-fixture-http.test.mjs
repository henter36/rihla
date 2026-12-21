import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createFixtureServer} from '../server/device-fixture.mjs';

const {draft,save}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const root='/unified-dated-destination-fixture';
const stage={requestId:save.requestId};
const requestPath='/requests/'+save.requestId;
const detail='/trips/'+draft.tripId;
const expected={...draft,status:'saved'};
async function host(t){
 const f=createFixtureServer({generationStrategy:'dated_fixture'});
 f.server.listen(0,f.host);
 await once(f.server,'listening');
 t.after(()=>{f.server.closeAllConnections();f.server.close()});
 const origin='http://127.0.0.1:'+f.server.address().port;
 async function request(path,status,body,token=f.token){
  const headers={'Content-Type':'application/json'};
  if(token){headers.Authorization='Bearer '+token}
  const res=await fetch(origin+path,{headers,method:body===undefined?'GET':'POST',body:JSON.stringify(body)});
  assert.equal(res.status,status,path);
  assert.equal(res.headers.get('cache-control'),'no-store');
  return res.json();
 }
 const call=(path,...args)=>request(root+path,...args);
 return {call,request,token:f.token,cleanup:f.cleanup};
}
test('dated HTTP walks all five routes with no duplicate save or inferred transport',async t=>{
 const {call}=await host(t);
 assert.deepEqual(await call('/trips',200),{trips:[]});
 assert.deepEqual(await call(requestPath,404),{error:'NOT_FOUND'});
 assert.deepEqual(await call('/requests',200,stage),draft);
 assert.deepEqual(await call(requestPath,200),draft);
 assert.deepEqual(await call('/trips',200),{trips:[]});
 assert.deepEqual(await call(detail,404),{error:'NOT_FOUND'});
 assert.deepEqual(await call('/requests',409,stage),{error:'REQUEST_CONFLICT'});
 assert.deepEqual(await call('/save',409,{...save,resultRevision:2}),{error:'REQUEST_CONFLICT'});
 const results=await Promise.all([call('/save',200,save),call('/save',200,save)]);
 assert.deepEqual(results,[expected,expected]);
 assert.deepEqual(await call(requestPath,200),expected);
 const list=await call('/trips',200);
 assert.deepEqual(list,{trips:[{id:draft.tripId,kind:draft.kind,revision:draft.revision,
  destination:draft.context.destination,timing:draft.timing,readiness:'conditional'}]});
 assert.deepEqual(await call('/trips/'+list.trips[0].id,200),expected);
 assert.deepEqual(await call('/requests',409,stage),{error:'REQUEST_CONFLICT'});
});
test('dated HTTP rejects extra data, foreign requests and update commands before consuming a preview',async t=>{
 const {call}=await host(t);
 const invalid={error:'INVALID_REQUEST'};
 for(const extra of [{ownerId:'other'},{authorizationRef:'fake'},{snapshot:draft}]){
  assert.deepEqual(await call('/requests',400,{...stage,...extra}),invalid);
 }
 assert.deepEqual(await call('/requests',403,{requestId:draft.tripId}),{error:'CONTEXT_NOT_AUTHORIZED'});
 assert.deepEqual(await call(requestPath,404),{error:'NOT_FOUND'});
 assert.deepEqual(await call('/requests',200,stage),draft);
 assert.deepEqual(await call('/save',400,{...save,tripId:draft.tripId,baseRevision:1}),invalid);
 assert.deepEqual(await call('/save',400,{...save,ownerId:'other'}),invalid);
 assert.deepEqual(await call('/requests/not-an-id',400),invalid);
 assert.deepEqual(await call(requestPath,200),draft);
});
test('isolated fixture hosts check live authorization on every request',async t=>{
 const a=await host(t),b=await host(t);
 const denied={error:'SESSION_NOT_LIVE'};
 assert.deepEqual(await a.call('/requests',401,stage,null),denied);
 assert.deepEqual(await a.call('/requests',200,stage),draft);
 const [own,foreign]=await Promise.all([a.call(requestPath,200),a.call(requestPath,401,undefined,b.token)]);
 assert.deepEqual(own,draft);
 assert.deepEqual(foreign,denied);
 assert.deepEqual(await b.call(requestPath,404),{error:'NOT_FOUND'});
 assert.deepEqual(await a.call('/save',401,save,b.token),denied);
 assert.deepEqual(await a.call('/save',200,save),expected);
 assert.deepEqual(await b.call('/trips',200),{trips:[]});
 a.cleanup();
 assert.deepEqual(await a.call(detail,401),denied);
 assert.deepEqual(await a.call('/trips',401),denied);
});
test('dated mode cannot enable booking changes or mix reference replay',()=>{
 assert.throws(()=>createFixtureServer({generationStrategy:'dated_fixture',bookingChanges:true}),{code:'FIXTURE_BOOKING_MODE_INVALID'});
 assert.throws(()=>createFixtureServer({generationStrategy:'dated_fixture',referenceReplay:{}}),{code:'FIXTURE_GENERATION_STRATEGY_INVALID'});
});

test('web connection probe and shell load use authenticated empty native lists before and after a dated save',async t=>{
 const {request,call}=await host(t);
 const health=await request('/health',200,undefined,null);
 assert.equal(health.fixture,true);
 assert.equal(health.generationStrategy,'dated_fixture');
 assert.deepEqual(await request('/trips',200),[]);
 assert.deepEqual(await request('/me/trips',200),{trips:[]});
 assert.deepEqual(await call(requestPath,404),{error:'NOT_FOUND'});
 assert.deepEqual(await call('/requests',200,stage),draft);
 assert.deepEqual(await call('/save',200,save),expected);
 assert.deepEqual(await request('/trips',200),[]);
 assert.deepEqual(await request('/me/trips',200),{trips:[]});
 const list=await call('/trips',200);
 assert.equal(list.trips.length,1);
 assert.equal(list.trips[0].id,draft.tripId);
 assert.deepEqual(await call(detail,200),expected);
});
test('connection probes reject missing, foreign or revoked credentials and cannot write native trips',async t=>{
 const a=await host(t),b=await host(t);
 const denied={error:'SESSION_NOT_LIVE'};
 for(const path of ['/trips','/me/trips']){
  assert.deepEqual(await a.request(path,401,undefined,null),denied);
  assert.deepEqual(await a.request(path,401,undefined,b.token),denied);
  assert.deepEqual(await a.request(path,404,{}),{error:'NOT_FOUND'});
 }
 assert.deepEqual(await a.request('/trips/'+draft.tripId,404),{error:'NOT_FOUND'});
 a.cleanup();
 assert.deepEqual(await a.request('/trips',401),denied);
 assert.deepEqual(await a.request('/me/trips',401),denied);
});
