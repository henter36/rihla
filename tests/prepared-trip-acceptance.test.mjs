import {assertSchema} from './contract-response-check.mjs';
// Real local HTTP and mobile selection helpers; all provider responses synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from '../server/index.mjs';
import {openStore} from '../server/store.mjs';
import {searchPlaces} from '../server/providers.mjs';
import {createFixtureServer,fixtureFetch,fixtureResearch} from '../server/device-fixture.mjs';
import h from '../mobile/generation-form.cjs';
import em from '../mobile/ui/edit-model.cjs';
import ap from '../mobile/ui/auto-places.cjs';
import p from '../mobile/trip-presentation.cjs';
const origin={latitude:42,longitude:2},token='synthetic-preparation-test-token';
async function sourceResearch(input){
 const source=await fixtureResearch(input);
 for(const card of source.activities){
  card.identity={activityId:card.id,venueName:card.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:card.place,point:origin,pointKind:'published_location_not_verified_entrance',sources:[{url:'https://example.invalid/'+card.id}]}]};
 }
 return source;
}
test('three-day HTTP journey delivers prepared activity matches to mobile, with no second search or premature save',async()=>{
 const store=openStore(':memory:'),searches=[],routes=[];
 const fetcher=async(url,options)=>{
  const body=JSON.parse(options.body);
  if(url==='https://places.googleapis.com/v1/places:searchText'){
   searches.push(body);
   const id=/^(fixture-[A-Za-z0-9_-]+)(?:\s|$)/.exec(body.textQuery)?.[1];
   if(!id)throw new Error('unexpected synthetic query');
   return new Response(JSON.stringify({places:[{id,displayName:{text:id},formattedAddress:'Synthetic address for '+id,location:origin}]}),{headers:{'Content-Type':'application/json'}});
  }
  if(url==='https://routes.googleapis.com/directions/v2:computeRoutes'){
   routes.push(body);
   return fixtureFetch(url,options);
  }
  throw new Error('unexpected external request');
 };
 const server=createServer({store,token,env:{GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key'},fetcher,generationResearcher:sourceResearch,generationPlaceSearch:searchPlaces});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port;
  async function req(path,data,status=200){
   const res=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
   const result=await res.json();assert.equal(res.status,status,JSON.stringify(result).slice(0,500));return result;
  }
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw=h.buildGeneration(h.journeyFixtureForm(),requestId,true);
  const draft=await req('/itineraries/generate',raw);
  assert.equal(draft.coverage.daysWithActivities,3);
  assert.equal(store.list().length,0);
  assert.equal(routes.length,0);
  const count=searches.length;
  assert.ok(count>0);
  assert.equal(new Set(searches.map(q=>q.textQuery)).size,count);
  assert.equal(draft.preparedPlaces.filter(s=>s.proposedPlace?.match==='matched').length,3);
  for(const station of draft.preparedPlaces){assertSchema('PreparedStationPlace',station);assert.equal(station.searchOutcome,'found')}
  assert.ok(draft.preparedPlaces.every(s=>s.savedPlaceId===null));
  const template=await req(path+'/route-review');
  assertSchema('RouteReviewTemplate',template);
  assert.ok(template.days.flatMap(d=>d.stops).every(s=>s.searchOutcome==='found'));
  assert.deepEqual((await req(path)).preparedPlaces,draft.preparedPlaces);
  assert.deepEqual((await req('/itineraries/generate',raw)).preparedPlaces,draft.preparedPlaces);
  assert.equal(searches.length,count);
  let uiSearches=0;
  const prepared=await ap.prepare({template,selection:em.routeSelection(template),chosen:{}},raw.destination,async()=>{uiSearches++;throw new Error('server prepared the proposals; do not search again')});
  assert.equal(uiSearches,0);
  const selection=prepared.route.selection;
  const missing=[];
  for(const [di,day] of selection.days.entries())for(const [si,stop] of day.stops.entries()){
   const evidence=template.days[di].stops[si];
   if(evidence.proposedPlace?.match==='matched'){
    assert.equal(stop.placeId,evidence.proposedPlace.placeId);
    assert.equal(stop.confirmed,true);
   }else{
    assert.equal(stop.confirmed,false);
    assert.ok(ap.serverOptions(evidence).length>0);
    missing.push(stop.label);
    // Synthetic traveler chooses one of the actual server candidates.
    stop.placeId=ap.serverOptions(evidence)[0].placeId;stop.confirmed=true;
   }
  }
  assert.ok(missing.includes('fixture-fixed'));
  assert.equal(searches.length,count);
  assert.equal(p.selectionReady(selection),true);
  const review=await req(path+'/route-review',selection);
  assert.equal(review.canApprove,true);
  assert.ok(routes.length>0);
  assert.equal(store.list().length,0);
  const saved=await req(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true},201);
  assert.equal(saved.bookingExecuted,false);
  assert.equal(saved.availabilityConfirmed,false);
  assert.equal(saved.trip.days.length,3);
  assert.equal(saved.trip.days[0].activities.find(a=>a.fixed).start,840);
  assert.equal(store.list().length,1);
  assert.equal(searches.length,count);
 }finally{await new Promise(resolve=>server.close(resolve));store.close()}
});

test('device fixture enables real server preparation without caller injection or provider network',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port;
  async function req(path,data){
   const res=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
   const result=await res.json();assert.ok(res.ok,JSON.stringify(result).slice(0,500));return result;
  }
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw=h.buildGeneration(h.journeyFixtureForm(),requestId,true);
  const draft=await req('/itineraries/generate',raw);
  assert.equal(draft.coverage.daysWithActivities,3);
  assert.equal(draft.preparedPlaces.filter(s=>s.proposedPlace?.match==='matched').length,3);
  assert.ok(draft.preparedPlaces.some(s=>s.label==='fixture-fixed'&&s.proposedPlace?.match==='uncertain'));
  assert.ok(draft.preparedPlaces.every(s=>s.savedPlaceId===null));
  assert.deepEqual((await req(path)).preparedPlaces,draft.preparedPlaces);
  const template=await req(path+'/route-review');
  const prepared=await ap.prepare({template,selection:em.routeSelection(template),chosen:{}},raw.destination,async()=>{throw new Error('unexpected mobile fallback')});
  assert.ok(prepared.route.selection.days.flatMap(d=>d.stops).some(s=>s.label==='fixture-fixed'&&!s.confirmed));
  assert.equal((await req('/trips')).length,1);
  // Explicitly choose the unresolved lodging/fixed stops from the actual server candidates.
  const selection=prepared.route.selection;
  for(const [di,day] of selection.days.entries())for(const [si,stop] of day.stops.entries()){
   if(stop.confirmed)continue;
   const candidate=ap.serverOptions(template.days[di].stops[si])[0];
   assert.ok(candidate);
   stop.placeId=candidate.placeId;stop.confirmed=true;
  }
  const review=await req(path+'/route-review',selection);
  assert.equal(review.canApprove,true);
  assert.equal((await req('/trips')).length,1);
  const beforeApproval=Date.now();
  const saved=await req(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true});
  const afterApproval=Date.now();
  assert.equal(saved.bookingExecuted,false);
  const tripPath='/trips/'+saved.trip.id;
  const model=await req(tripPath+'/model');
  assert.equal(model.revision,saved.trip.revision);
  const expected=new Map(selection.days.flatMap(day=>day.stops.map(stop=>[JSON.stringify([day.dayId,stop.id]),stop.placeId])));
  const observed=new Map();
  // Ensure a timestamp regenerated during the later reads falls outside the approval interval.
  await new Promise(resolve=>setTimeout(resolve,20));
  for(const day of selection.days){
   const proposal=await req(tripPath+'/proposals',{kind:'delay',day:day.dayId,minutes:0});
   const routePath=tripPath+'/proposals/'+proposal.id+'/route-review';
   const later=await req(routePath);
   assert.deepEqual(await req(routePath),later);
   const seen=new Set();
   for(const row of later.days)for(const stop of row.stops){
    const key=JSON.stringify([row.dayId,stop.id]);
    assert.ok(expected.has(key),key);
    assert.ok(!seen.has(key),'duplicate station '+key);
    seen.add(key);
    assert.equal(stop.savedPlaceId,expected.get(key),stop.label);
    const savedAt=Date.parse(stop.savedAt);
    assert.ok(savedAt>=beforeApproval&&savedAt<=afterApproval,stop.savedAt);
    if(observed.has(key))assert.equal(stop.savedAt,observed.get(key));
    observed.set(key,stop.savedAt);
   }
  }
  assert.deepEqual(new Set(observed.keys()),new Set(expected.keys()));
  assert.deepEqual(new Set(model.days.map(day=>day.id)),new Set(selection.days.map(day=>day.dayId)));
  assert.equal(model.days.length,selection.days.length);
  for(const day of model.days){
   const items=day.items.filter(item=>item.kind==='activity'||item.kind==='booking');
   const stops=selection.days.find(row=>row.dayId===day.id).stops.filter(stop=>stop.id!=='$start'&&stop.id!=='$end');
   assert.deepEqual(new Set(items.map(item=>item.id)),new Set(stops.map(stop=>stop.id)));
   assert.equal(items.length,stops.length);
   for(const item of items){
    const key=JSON.stringify([day.id,item.id]);
    assert.ok(expected.has(key),key);
    assert.equal(item.placeId,expected.get(key),item.id);
   }
  }
  assert.equal((await req('/trips')).length,2);
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
test('local test server opts in only with generation enabled, explicit preparation flag and maps config',async()=>{
 for(const enabled of [false,true]){
  const store=openStore(':memory:');let calls=0;
  const env={RIHLA_GENERATION_ENABLED:'1',GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key',RIHLA_GENERATION_PREPARE_PLACES:enabled?'1':'0'};
  const fetcher=async(url,options)=>{assert.equal(url,'https://places.googleapis.com/v1/places:searchText');calls++;return fixtureFetch(url,options)};
  const server=createServer({store,token,env,fetcher,generationResearcher:sourceResearch});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
   const base='http://127.0.0.1:'+server.address().port;
   const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
   const {requestId}=await (await fetch(base+'/itineraries/request-id',{headers})).json();
   const raw=h.buildGeneration(h.journeyFixtureForm(),requestId,true);
   const res=await fetch(base+'/itineraries/generate',{method:'POST',headers,body:JSON.stringify(raw)});
   const draft=await res.json();assert.ok(res.ok,JSON.stringify(draft).slice(0,500));
   assert.equal(calls>0,enabled);
   assert.equal((draft.preparedPlaces??[]).some(s=>s.proposedPlace?.match==='matched'),enabled);
   const count=calls;
   await fetch(base+'/itineraries/'+requestId,{headers});
   assert.equal(calls,count);
  }finally{await new Promise(resolve=>server.close(resolve));store.close()}
 }
});

test('duplicate HTTP generation and draft/template reads await the same in-flight preparation',async()=>{
 const store=openStore(':memory:'),searches=[];
 let release,entered;
 const pending=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{entered=resolve});
 const fetcher=async(url,options)=>{
  assert.equal(url,'https://places.googleapis.com/v1/places:searchText');
  searches.push(JSON.parse(options.body).textQuery);
  if(searches.length===1){entered();await pending}
  return fixtureFetch(url,options);
 };
 const server=createServer({store,token,env:{GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key'},fetcher,generationResearcher:sourceResearch,generationPlaceSearch:searchPlaces});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const requests=[];
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const req=async(path,data)=>{const res=await fetch(base+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});assert.equal(res.status,200);return res.json()};
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw=h.buildGeneration(h.journeyFixtureForm(),requestId,true);
  requests.push(req('/itineraries/generate',raw));
  await started;
  const settled=[];
  for(const [p,data] of [['/itineraries/generate',raw],[path,undefined],[path+'/route-review',undefined]])requests.push(req(p,data).then(x=>{settled.push(p);return x}));
  await req('/itineraries/request-id');
  assert.deepEqual(settled,[]);
  assert.equal(searches.length,1);
  release();
  const [first,duplicate,read,template]=await Promise.all(requests);
  assert.deepEqual(duplicate.preparedPlaces,first.preparedPlaces);
  assert.deepEqual(read.preparedPlaces,first.preparedPlaces);
  assert.ok(template.days.flatMap(d=>d.stops).some(s=>s.proposedPlace?.match==='matched'));
  assert.equal(new Set(searches).size,searches.length);
  assert.equal(store.list().length,0);
 }finally{release();await Promise.allSettled(requests);await new Promise(resolve=>server.close(resolve));store.close()}
});

test('empty and failed searches are distinguishable in HTTP draft and template without another provider call',async()=>{
 const store=openStore(':memory:'),calls=[];
 const fetcher=async(url,options)=>{
  assert.equal(url,'https://places.googleapis.com/v1/places:searchText');
  const {textQuery}=JSON.parse(options.body);calls.push(textQuery);
  if(textQuery.includes('fixture-fixed')){throw new Error('synthetic failure')}
  return new Response(JSON.stringify({places:[]}),{headers:{'Content-Type':'application/json'}});
 };
 const server=createServer({store,token,env:{GOOGLE_MAPS_API_KEY:'synthetic-not-a-provider-key'},fetcher,generationResearcher:sourceResearch,generationPlaceSearch:searchPlaces});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  const req=async(path,data)=>{const res=await fetch(base+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});assert.equal(res.status,200);return res.json()};
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const draft=await req('/itineraries/generate',h.buildGeneration(h.journeyFixtureForm(),requestId,true));
  const count=calls.length;
  assert.ok(draft.preparedPlaces.some(s=>s.searchOutcome==='no_matches'));
  assert.ok(draft.preparedPlaces.some(s=>s.label==='fixture-fixed'&&s.searchOutcome==='provider_failed'));
  assert.ok(draft.preparedPlaces.every(s=>s.proposedPlace===null));
  const template=await req(path+'/route-review');assertSchema('RouteReviewTemplate',template);
  for(const day of template.days){for(const stop of day.stops){const row=draft.preparedPlaces.find(s=>s.dayId===day.dayId&&s.stopId===stop.id&&s.label===stop.label);assert.equal(stop.searchOutcome,row?.searchOutcome)}}
  assert.deepEqual((await req(path)).preparedPlaces,draft.preparedPlaces);
  assert.equal(calls.length,count);assert.equal(store.list().length,0);
 }finally{await new Promise(resolve=>server.close(resolve));store.close()}
});
