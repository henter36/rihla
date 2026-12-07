import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {createFixtureServer} from '../server/device-fixture.mjs';
import {assertCurrentResponse,assertSchema} from './contract-response-check.mjs';
import h from '../mobile/generation-form.cjs';
test('current responses no longer reference Unverified; proposed operations remain proposed',()=>{
 const y=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');let response=false,proposed=0;
 for(const line of y.split('\n')){
  if(/^ {4}(get|post|put|patch|delete):/.test(line)||/^\S/.test(line))response=false;
  if(line==='      responses:')response=true;
  if(line==='      x-status: "proposed"')proposed++;
  if(response)assert.ok(!line.includes('/Unverified'),'unverified response');
 }
 assert.equal(proposed,19);// 1 + 5 privacy (#30) + 1 activity album (#39) + 3 mail/gaps + 2 booking review (#184) + 5 booking requests (#196) + 2 generation audit (#300); wishlist promoted by #111; + 2 generation jobs (#320)
 assert.throws(()=>assertSchema('TripModel',{schemaVersion:1,days:[]}));
 assert.throws(()=>assertSchema('RouteReviewReady',{status:'route_review_blocked',canApprove:false}));
});
test('actual HTTP responses match the documented traveler subset',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 const base='http://127.0.0.1:'+f.server.address().port;
 async function req(path,data){
  const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal(r.status,200,path);return r.json();
 }
 try{
  const trips=await req('/trips');assertCurrentResponse('listTrips',200,trips);
  assertCurrentResponse('readTripModel',200,await req('/trips/'+trips[0].id+'/model'));
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const draft=await req('/itineraries/generate',h.buildGeneration(h.journeyFixtureForm(),requestId,true));
  assertCurrentResponse('generateItinerary',200,draft);
  assertCurrentResponse('readItinerary',200,await req(path));
  assertCurrentResponse('itineraryRouteTemplate',200,await req(path+'/route-review'));
  assertCurrentResponse('placesPreview',200,await req('/places/preview',{query:'fixture-park'}));
 }finally{await new Promise(r=>f.server.close(r))}
});
