import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import generation from '../mobile/generation-form.cjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const before=Date.parse('2027-01-01T08:00:00Z'),date='2027-01-02';
const activity=(id,title,start,end)=>({id,name:title,place:'fixture-'+id,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start,end}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]});
async function setup(t){
 let clock=before;
 const fixture=createOwnedSessionFixture({sessionClock:()=>clock,planningClock:()=>before,generationResearcher:async()=>({activities:[activity('park','Park','10:00','11:00'),activity('museum','Museum','13:00','14:00')],preview:{trip:{days:[]}}})});
 t.after(async()=>{if(fixture.server.listening)await new Promise(resolve=>fixture.server.close(resolve));fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 const url='http://127.0.0.1:'+fixture.server.address().port,[a,b]=fixture.accounts;
 async function req(account,path,data,status=200,extra={},method=data===undefined?'GET':'POST'){
  const r=await fetch(url+path,{method,headers:{'Content-Type':'application/json',...(account?{Authorization:'Bearer '+account.token}:{}),...extra},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const result=await r.json();assert.equal(r.status,status,JSON.stringify(result));assert.equal(r.headers.get('cache-control'),'no-store');return result;
 }
 return {a,b,req,advance:n=>clock+=n};
}
const input={days:[{id:'d1',date,zone:'Europe/Madrid',startPlace:'fixture-base',endPlace:'fixture-base',start:540,end:1080,mode:'walk',activities:[{id:'a1',title:'Synthetic visit',place:'fixture-base',start:600,duration:30}]}]};
test('shared database authenticated sessions: create, list, read, model and mutation isolation',async t=>{
 const {a,b,req}=await setup(t);
 await req(null,'/trips',undefined,401);await req({token:'0'.repeat(64)},'/trips',undefined,401);
 const first=await req(a,'/trips',{...input,ownerId:b.id},201,{'X-User-Id':b.id});
 const second=await req(b,'/trips',input,201);
 assert.deepEqual((await req(a,'/trips')).map(x=>x.id),[first.trip.id]);
 assert.deepEqual((await req(b,'/trips?ownerId='+a.id,undefined,200,{'X-User-Id':a.id})).map(x=>x.id),[second.trip.id]);
 const root='/trips/'+first.trip.id;
 assert.equal((await req(a,root)).trip.id,first.trip.id);
 for(const path of [root,root+'/model',root+'/active-replan?dayId=d1'])await req(b,path,undefined,404);
 for(const suffix of ['/notes','/bookings','/proposals','/edit-preview','/active-replan','/active-approve','/proposals/guessed/approve','/proposals/guessed/route-approve'])await req(b,root+suffix,{},404);
 assert.equal((await req(a,root)).trip.revision,first.trip.revision);
 await req(a,'/usage',undefined,404);await req(a,'/places/preview',{},404);
});
test('traveler home loads its own trip summaries through the authenticated fixture',async t=>{
 const {a,b,req}=await setup(t),{trip:first}=await req(a,'/trips',input,201),{trip:second}=await req(b,'/trips',input,201);
 await req(null,'/me/trips',undefined,401);
 const owner=await req(a,'/me/trips');
 assertCurrentResponse('listTripSummaries',200,owner);
 assert.deepEqual(owner.trips.map(x=>x.id),[first.id]);
 const other=await req(b,'/me/trips',undefined,200,{'X-User-Id':a.id});
 assertCurrentResponse('listTripSummaries',200,other);
 assert.deepEqual(other.trips.map(x=>x.id),[second.id]);
 await req(a,'/me/trips',{},404);
});
test('draft and proposal references cannot cross shared database account boundaries',async t=>{
 const {a,b,req}=await setup(t),{requestId}=await req(a,'/itineraries/request-id');
 const f={...generation.initialForm(true,before),startDate:date,endDate:date,zone:'Europe/Madrid',start:'09:00',end:'18:00',fixed:[]},path='/itineraries/'+requestId;
 const draft=await req(a,'/itineraries/generate',generation.buildGeneration(f,requestId,true,before));assert.ok(draft.trip.id);
 assert.equal((await req(a,path)).trip.id,draft.trip.id);
 for(const suffix of ['', '/route-review'])assert.equal((await req(b,path+suffix,undefined,404)).trip,undefined);
 for(const suffix of ['/route-review','/edit-preview','/edit-accept','/approve'])assert.equal((await req(b,path+suffix,{},404)).trip,undefined);
 const ta=await req(a,'/trips',input,201),tb=await req(b,'/trips',input,201);
 const p=await req(a,'/trips/'+ta.trip.id+'/proposals',{kind:'delay',day:'d1',minutes:5},201);
 for(const suffix of ['/route-review','/approve','/route-approve'])await req(b,'/trips/'+tb.trip.id+'/proposals/'+p.id+suffix,suffix==='/route-review'?undefined:{},404);
 assert.equal((await req(b,'/trips/'+tb.trip.id)).trip.revision,tb.trip.revision);
});

test('logout revokes session, expiry denies access, other account remains active',async t=>{
 const {a,b,req,advance}=await setup(t);
 const created=await req(b,'/trips',input,201);
 await req(a,'/session/logout',{},200);
 await req(a,'/trips',undefined,401);await req(a,'/session/logout',{},401);
 assert.equal((await req(b,'/trips/'+created.trip.id)).trip.id,created.trip.id);
 advance(8*60*60*1000);
 await req(b,'/trips',undefined,401);await req(b,'/trips/'+created.trip.id+'/notes',{},401);
});

test('revoked session cannot finish a delayed write after request body begins',async t=>{
 const fixture=createOwnedSessionFixture({sessionClock:()=>before,planningClock:()=>before});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}fixture.cleanup()});
 const [a,b]=fixture.accounts,port=fixture.server.address().port,body=JSON.stringify(input),entered=once(fixture.server,'request');
 const pending=new Promise((resolve,reject)=>{
  const req=http.request({hostname:'127.0.0.1',port,path:'/trips',method:'POST',headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));res.on('error',reject);
  });
  req.on('error',reject);req.write(body.slice(0,10));
  entered.then(async()=>{
   const logout=await fetch('http://127.0.0.1:'+port+'/session/logout',{method:'POST',headers:{Authorization:'Bearer '+a.token}});
   assert.equal(logout.status,200);await logout.text();req.end(body.slice(10));
  }).catch(reject);
 });
 const result=await pending;
 assert.equal(result.status,401);assert.equal(result.body.error,'SESSION_NOT_LIVE');
 assert.deepEqual(fixture.inspectOwner(a.id,s=>s.list()),[]);
 const other=await fetch('http://127.0.0.1:'+port+'/trips',{headers:{Authorization:'Bearer '+b.token}});
 assert.equal(other.status,200);assert.deepEqual(await other.json(),[]);
});
test('revocation during async generation suppresses the private response and draft save',async t=>{
 let started,release;
 const entered=new Promise(r=>started=r),gate=new Promise(r=>release=r);
 const fixture=createOwnedSessionFixture({sessionClock:()=>before,planningClock:()=>before,generationResearcher:async()=>{
  started();await gate;
  return {activities:[activity('park','Private result','10:00','11:00')],preview:{trip:{days:[]}}};
 }});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 t.after(async()=>{release();if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}fixture.cleanup()});
 const [a]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port,headers={Authorization:'Bearer '+a.token,'Content-Type':'application/json'};
 const {requestId}=await (await fetch(base+'/itineraries/request-id',{headers})).json();
 const f={...generation.initialForm(true,before),startDate:date,endDate:date,zone:'Europe/Madrid',start:'09:00',end:'18:00',fixed:[]};
 const pending=fetch(base+'/itineraries/generate',{method:'POST',headers,body:JSON.stringify(generation.buildGeneration(f,requestId,true,before))});
 await entered;
 const logout=await fetch(base+'/session/logout',{method:'POST',headers});assert.equal(logout.status,200);await logout.text();
 release();
 const result=await pending;assert.equal(result.status,401);const response=await result.json();
 assert.equal(response.error,'SESSION_NOT_LIVE');assert.ok(!JSON.stringify(response).includes('Private result'));assert.deepEqual(fixture.inspectOwner(a.id,s=>s.list()),[]);
});

test('authenticated preferences are isolated by session and cannot be written after revocation',async t=>{
 const {a,b,req}=await setup(t);
 const path='/me/preferences';
 const initial=await req(a,path);
 assert.deepEqual(await req(b,path),initial);
 const changed=await req(a,path,{...initial,interests:['nature'],maxWalkKm:2},200,{'X-User-Id':b.id},'PUT');
 assert.equal(changed.revision,1);
 assert.deepEqual(changed.interests,['nature']);
 assert.deepEqual(await req(b,path+'?ownerId='+a.id,undefined,200,{'X-User-Id':a.id}),initial);
 await req(a,path,initial,409,{},'PUT');
 await req(a,path,{...changed,ownerId:b.id},400,{},'PUT');
 assert.deepEqual(await req(a,path),changed);
 await req(null,path,undefined,401);
 await req(a,'/session/logout',{},200);
 await req(a,path,undefined,401);
 await req(a,path,changed,401,{},'PUT');
 assert.deepEqual(await req(b,path),initial);
});

test('opt-in fixture host schedules an accepted job independently of the traveler session',async t=>{
 let calls=0;
 const fixture=createOwnedSessionFixture({sessionClock:()=>before,planningClock:()=>before,privacyClock:()=>before,generationResearcher:async()=>{calls++;return {activities:[],preview:{trip:{days:[]}}}},generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 await fixture.runGenerationSchedule();
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port,headers={Authorization:'Bearer '+a.token,'Content-Type':'application/json'};
 const {requestId}=await (await fetch(base+'/itineraries/request-id',{headers})).json();
 const raw={requestId,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
 fixture.inspectOwner(a.id,store=>store.acceptGenerationQueue(raw));
 const logout=await fetch(base+'/session/logout',{method:'POST',headers});assert.equal(logout.status,200);await logout.text();
 const result=await fixture.runGenerationSchedule();
 assert.deepEqual(result,{draftReady:1,idle:1,busy:0,notTaken:0,failed:0});
 assert.equal(fixture.inspectOwner(a.id,store=>store.readGenerationDraft(requestId)).snapshot.trip.days[0].activities[0].start,840);
 assert.equal(fixture.inspectOwner(b.id,store=>store.readGenerationDraft(requestId)),null);
 assert.equal((await fixture.runGenerationSchedule()).idle,2);
 assert.equal(calls,1);
 const blocked=await fetch(base+'/itineraries/'+requestId,{headers});assert.equal(blocked.status,401);await blocked.text();
});

test('owned fixture uses the mobile development health and token handshake without exposing a raw session',async t=>{
 const {a,b,req}=await setup(t);
 assert.match(a.token,/^rihla-fixture-[0-9a-f]{64}$/);
 assert.match(b.token,/^rihla-fixture-[0-9a-f]{64}$/);
 assert.notEqual(a.token,b.token);
 const health=await req(null,'/health');
 // Health uses block YAML rather than the flow-schema subset of the helper.
 assert.deepEqual(health,{status:'ok',mode:'synthetic-owned-session-fixture',fixture:true,openaiConfigured:false,mapsConfigured:false,providerResponses:'synthetic'});
 await req({token:a.token.slice('rihla-fixture-'.length)},'/trips',undefined,401);
 await req({token:'rihla-fixture-'+'0'.repeat(64)},'/trips',undefined,401);
 await req(null,'/health?owner='+a.id,undefined,401);
 await req(a,'/health',{},404);
 await req(a,'/trips',input,201);
 assert.equal((await req(a,'/me/trips')).trips.length,1);
 assert.deepEqual((await req(b,'/me/trips')).trips,[]);
 await req(a,'/session/logout',{},200);
 await req(a,'/trips',undefined,401);
});
