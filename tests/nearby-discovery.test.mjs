import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeNearby,nearbyDiscovery} from '../server/nearby-discovery.mjs';
import {searchNearbyText} from '../server/providers.mjs';
import {createServer} from '../server/index.mjs';
import {once} from 'node:events';
const req={category:'restaurant',query:'دجاج',consent:true,origin:{kind:'point',point:{latitude:42.000123,longitude:2.000456}},radiusMeters:3000};
const place=(id,latitude,longitude)=>({placeId:id,name:id,address:'Public address',mapUrl:null,point:{latitude,longitude}});
const env={},fetcher=async()=>{throw Error('network forbidden')};
test('explicit consent, category or query, and valid origin required',()=>{for(const bad of [{...req,consent:false},{...req,origin:{kind:'point',point:{latitude:91,longitude:2}}},{...req,radiusMeters:500},{...req,origin:{...req.origin,accuracyMeters:4000}},{...req,providerKey:'not allowed'}])assert.throws(()=>normalizeNearby(bad));});
test('manual locality remains usable without any coordinate or distance claim',async()=>{let input;const out=await nearbyDiscovery({category:'market',origin:{kind:'locality',locality:'City centre, City, Country'},consent:true},{env,fetcher,search:async x=>{input=x;return {places:[place('shop',42,2)]}}});assert.ok(input.query.includes('City centre'));assert.equal(input.point,undefined);assert.equal(out.places[0].approxDistanceMeters,null);assert.equal(out.routeRequests,0);assert.equal(out.originKind,'locality')});
test('point is rounded, radius enforced after provider bias, unknown coordinates excluded',async()=>{let input;const out=await nearbyDiscovery(req,{env,fetcher,search:async x=>{input=x;return {places:[place('far',43,2),place('farther',42.02,2),place('near',42.001,2),{placeId:'unknown',name:'unknown'}]}}});assert.deepEqual(input.point,{latitude:42,longitude:2});assert.deepEqual(out.places.map(p=>p.placeId),['near','farther']);assert.equal(out.excludedOutsideRadius,1);assert.equal(out.excludedUnknownLocation,1);assert.equal(out.minimumUncertaintyMeters,160);assert.ok(!JSON.stringify(out).includes('42.000123'));assert.ok(out.places.every(p=>p.openingStatus==='unknown'))});
test('different point changes results without using a prior user profile',async()=>{const search=async()=>({places:[place('A',42,2),place('B',43,2)]});const a=await nearbyDiscovery(req,{env,fetcher,search});const b=await nearbyDiscovery({...req,origin:{kind:'point',point:{latitude:43,longitude:2}}},{env,fetcher,search});assert.deepEqual(a.places.map(p=>p.placeId),['A']);assert.deepEqual(b.places.map(p=>p.placeId),['B'])});
test('explicit route mode compares at most three, unmeasured results remain unknown',async()=>{const calls=[];const out=await nearbyDiscovery({...req,routeMode:'walk'},{env,fetcher,search:async()=>({places:[1,2,3,4,5].map(n=>place('p'+n,42+n*.001,2))}),route:async x=>{calls.push(x);return {status:'provider_response',source:'Google Maps',durationMinutes:10-Number(x.destinationPlaceId.slice(1)),distanceMeters:600}}});assert.equal(calls.length,3);assert.equal(out.places[0].placeId,'p3');assert.equal(out.places[4].route,null);assert.deepEqual(calls[0].originPoint,{latitude:42,longitude:2});assert.ok(out.places[0].route.trafficConfirmed===false)});
test('quota failure stops further routing and never claims a route',async()=>{let calls=0;const out=await nearbyDiscovery({...req,routeMode:'car'},{env,fetcher,search:async()=>({places:[place('a',42,2),place('b',42.001,2)]}),route:async()=>{calls++;throw Object.assign(Error('limit'),{code:'PROVIDER_DAILY_LIMIT_REACHED'})}});assert.equal(calls,1);assert.equal(out.places[0].route,null);assert.equal(out.places[1].routeStatus,'not_checked')});
test('adapter sends exactly one Places text query with openNow filter; does not assert hours',async()=>{let n=0;const out=await nearbyDiscovery({...req,openNow:true},{env:{GOOGLE_MAPS_API_KEY:'test'},fetcher:async(u,o)=>{n++;assert.equal(u,'https://places.googleapis.com/v1/places:searchText');const b=JSON.parse(o.body);assert.equal(b.openNow,true);assert.deepEqual(b.locationBias.circle.center,{latitude:42,longitude:2});assert.ok(!o.headers['X-Goog-FieldMask'].includes('OpeningHours'));return new Response(JSON.stringify({places:[{id:'a',displayName:{text:'Cafe'},location:{latitude:42,longitude:2}}]}))}});assert.equal(n,1);assert.equal(out.places[0].openingStatus,'unknown');assert.equal(out.places[0].providerOpenNowFilterRequested,true)});
test('HTTP endpoint authenticates and never reads or modifies trip store; coordinate not sent to OpenAI',async()=>{let calls=0;const token='test-nearby-token-1234',store=new Proxy({},{get(){throw Error('trip store must not be accessed')}}),server=createServer({store,token,env:{GOOGLE_MAPS_API_KEY:'test'},fetcher:async(u,o)=>{calls++;assert.ok(u.startsWith('https://places.googleapis.com/'));return new Response(JSON.stringify({places:[{id:'a',displayName:{text:'Cafe'},location:{latitude:42,longitude:2}}]}))}});server.listen(0,'127.0.0.1');await once(server,'listening');try{const url='http://127.0.0.1:'+server.address().port+'/discover/nearby';const post=(b,auth)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(b)});assert.equal((await post(req,false)).status,401);assert.equal((await post({...req,consent:false},true)).status,400);const r=await post(req,true);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).places.length,1);assert.equal(calls,1)}finally{await new Promise(resolve=>server.close(resolve))}});

test('daily outing checks both directions and visit time within the existing three route request budget',async()=>{
 const calls=[];
 const out=await nearbyDiscovery({...req,routeMode:'walk',outing:{availableMinutes:90,visitMinutes:45}},{env,fetcher,search:async()=>({places:[place('a',42,2),place('b',42.001,2),place('c',42.002,2)]}),route:async x=>{
  calls.push(x);return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId?15:10};
 }});
 assert.equal(calls.length,3);assert.equal(out.routeRequests,3);
 assert.deepEqual(calls[0].originPoint,{latitude:42,longitude:2});assert.equal(calls[0].destinationPlaceId,'a');
 assert.equal(calls[1].originPlaceId,'a');assert.deepEqual(calls[1].destinationPoint,{latitude:42,longitude:2});
 assert.equal(out.places[0].outing.status,'fits_estimated_budget');assert.equal(out.places[0].outing.totalMinutes,80);assert.equal(out.places[0].outing.remainingMinutes,10);
 assert.equal(out.places[1].outing.status,'return_not_checked');assert.equal(out.places[1].outing.totalMinutes,null);
 assert.equal(out.places[2].outing.status,'not_checked');assert.equal(out.openingHoursVerified,false);
});
test('outbound time exceeding budget skips return and checks next candidate, never assumes a return duration',async()=>{
 const calls=[];const out=await nearbyDiscovery({...req,routeMode:'car',outing:{availableMinutes:60,visitMinutes:30}},{env,fetcher,search:async()=>({places:[place('a',42,2),place('b',42.001,2)]}),route:async x=>{
  calls.push(x);return {status:'provider_response',source:'Google Maps',durationMinutes:x.destinationPlaceId==='a'?40:5};
 }});
 assert.equal(calls.length,3);assert.equal(out.places[0].placeId,'b');assert.equal(out.places[0].outing.totalMinutes,50);
 assert.equal(out.places[1].outing.status,'exceeds_budget_without_return');assert.equal(out.places[1].outing.returnMinutes,null);
});
test('failed return never counts as time fit; invalid outing requests rejected before provider calls',async()=>{
 const raw={...req,routeMode:'walk',outing:{availableMinutes:90,visitMinutes:45}};let calls=0;
 const out=await nearbyDiscovery(raw,{env,fetcher,search:async()=>({places:[place('a',42,2)]}),route:async x=>{calls++;if(x.originPlaceId)throw Object.assign(Error('limit'),{code:'PROVIDER_DAILY_LIMIT_REACHED'});return {status:'provider_response',source:'Google Maps',durationMinutes:10}}});
 assert.equal(calls,2);assert.equal(out.places[0].outing.status,'route_unavailable');assert.equal(out.places[0].outing.totalMinutes,null);
 for(const bad of [{...raw,routeMode:undefined},{...raw,outing:{availableMinutes:30,visitMinutes:25}},{...raw,origin:{kind:'locality',locality:'City'},radiusMeters:undefined}])assert.throws(()=>normalizeNearby(bad),{code:'NEARBY_OUTING_INVALID'});
});
