import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createFixtureServer,fixtureBinding,fixtureFetch,fixtureToken} from '../server/device-fixture.mjs';
import connection from '../mobile/dev-connection.cjs';
import newTripForm from '../mobile/ui/new-trip-model.cjs';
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

test('model_first device fixture runs V3 queued generation and serves the same cited draft on reopen',async()=>{
 const f=createFixtureServer({generationStrategy:'model_first'});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port,headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  assert.equal(f.generationStrategy,'model_first');
  assert.equal((await (await fetch(base+'/health')).json()).generationStrategy,'model_first');
  const startDate=new Date(Date.now()+2*86400000).toISOString().slice(0,10),endDate=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
  const requestId='11111111-1111-4111-8111-111111111111';
  const raw={requestId,destination:'Madrid',startDate,endDate,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true};
  const post=()=>fetch(base+'/itineraries/jobs',{method:'POST',headers,body:JSON.stringify(raw)});
  assert.equal((await fetch(base+'/itineraries/jobs/'+requestId)).status,401);
  assert.equal((await post()).status,202);
  let job;
  for(let i=0;i<100;i++){
   job=await (await fetch(base+'/itineraries/jobs/'+requestId,{headers})).json();
   if(!['queued','running'].includes(job.status))break;
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  assert.equal(job.status,'draft_ready',JSON.stringify(job));
  const read=async()=>{const response=await fetch(base+'/itineraries/'+requestId,{headers});const draft=await response.json();assert.equal(response.status,200,JSON.stringify(draft));return draft};
  const draft=await read();
  assert.equal(draft.trip.days.length,3);
  assert.equal(draft.allocationStrategy,'model_schedule_hint');
  assert.equal(draft.trip.days.flatMap(d=>d.activities).length,3);
  assert.ok(draft.trip.days.every(d=>d.activities[0]?.start===660));
  assert.ok(draft.model.sources.some(s=>JSON.stringify(s).includes('agenda.example.org')));
  assert.equal(draft.canApprove,false);
  assert.equal((await post()).status,200);
  assert.deepEqual((await read()).trip,draft.trip);
  assert.deepEqual((await read()).model,draft.model);
 }finally{await new Promise(resolve=>f.server.close(resolve));await f.cleanup()}
});

test('device CLI recognizes explicit model-first mode without changing existing LAN binding policy',()=>{
 const script=new URL('../scripts/device-fixture.mjs',import.meta.url);
 for(const flags of [['--addresses'],['--model-first','--addresses'],['--model-first','--booking-changes','--addresses']]){
  const result=spawnSync(process.execPath,[fileURLToPath(script),...flags],{encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
 }
 const invalid=spawnSync(process.execPath,[fileURLToPath(script),'--model-first','--lan-tls'],{encoding:'utf8'});
 assert.equal(invalid.status,1);assert.match(invalid.stderr,/Usage:/);
});

test('reference_model device fixture accepts the current phone form, retains three visits and saves once',async()=>{
 const f=createFixtureServer({generationStrategy:'reference_model'});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port;
  const headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  const get=async path=>fetch(base+path,{headers});
  const post=async(path,body)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await (await get('/health')).json()).generationStrategy,'reference_model');
  assert.equal((await fetch(base+'/me/trips')).status,401);
  assert.equal((await fetch(base+'/trips')).status,401);
  assert.equal((await fetch(base+'/trips',{headers:{Authorization:'Bearer invalid'}})).status,401);
  const probe=await get('/trips');
  assert.equal(probe.status,200);
  assert.deepEqual(await probe.json(),[]);
  const {requestId}=await (await get('/itineraries/request-id')).json();
  const date=new Date(Date.now()+14*86400000).toISOString().slice(0,10);
  const input={requestId,destination:'مدريد التجريبية',startDate:date,endDate:date,
   planning:{basePlace:'fixture-base',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},
   activityPreferences:{interests:['culture'],maxDailyActivities:3},
   fixedAppointments:[{date,title:'موعد اختبار ثابت',place:'fixture-fixed',start:840,duration:30}],consent:true};
  const jobs='/itineraries/jobs',draft='/itineraries/'+requestId;
  assert.equal((await post(jobs,{...input,planning:{...input.planning,basePlace:'private lodging'}})).status,400);
  const first=await post(jobs,input);
  assert.equal(first.status,200);
  const status=await first.json();
  assert.equal(status.status,'draft_ready',JSON.stringify(status));
  assert.deepEqual(await (await post(jobs,input)).json(),status);
  assert.equal((await post(jobs,{...input,planning:{...input.planning,mode:'transit'}})).status,409);
  const plan=await (await get(draft)).json();
  assert.equal(plan.canApprove,true);
  assert.equal(plan.referencePlan.days[0].visits.length,3);
  assert.equal(plan.referencePlan.days[0].legs.length,4);
  assert.ok(plan.referencePlan.days[0].legs.every(l=>l.departAt.endsWith(':00Z')&&l.arriveAt.endsWith(':00Z')));
  assert.equal(plan.referencePlan.days[0].visits[2].protectedActivityId,'user-fixed-1');
  const otherId=(await (await get('/itineraries/request-id')).json()).requestId;
  const other=await post(jobs,{...input,requestId:otherId,planning:{...input.planning,end:1140},fixedAppointments:[]});
  assert.equal((await other.json()).status,'draft_ready');
  const shorter=(await (await get('/itineraries/'+otherId)).json()).referencePlan.days[0];
  assert.equal(shorter.visits[2].protectedActivityId,null);
  assert.equal(shorter.end,1140);
  assert.equal(shorter.visits.length,3);
  assert.equal(shorter.legs.length,4);
  assert.equal(plan.referencePlan.days[0].end,1200);
  assert.equal((await (await get(draft)).json()).referencePlan.days[0].visits[2].protectedActivityId,'user-fixed-1');
  const saved=await post(draft+'/approve',{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true});
  assert.equal(saved.status,201);
  const {trip}=await saved.json();
  assert.deepEqual((await (await get('/trips/'+trip.id+'/model')).json()).referencePlan,plan.referencePlan);
  assert.equal((await (await get('/me/trips')).json()).trips[0].id,trip.id);
  assert.deepEqual(await (await get('/trips')).json(),[]);
  assert.equal((await post('/trips',{})).status,404);
  assert.equal((await post('/trips/'+trip.id+'/bookings',{})).status,404);
 }finally{await new Promise(resolve=>{f.server.close(resolve);f.server.closeAllConnections()})}
});

test('partial reference device host accepts only approved synthetic form and saves without redispatch',async()=>{
 const f=createFixtureServer({generationStrategy:'reference_model',referencePartial:true});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port;
  const headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json','X-Rihla-Reference-Plan-Version':'3'};
  const get=path=>fetch(base+path,{headers});
  const post=(path,body)=>fetch(base+path,{headers,method:'POST',body:JSON.stringify(body)});
  const health=await (await get('/health')).json();
  assert.equal(health.referencePlanVersion,3);
  assert.equal(health.providerResponses,'synthetic');
  assert.equal(health.openaiConfigured,false);
  assert.equal((await fetch(base+'/me/trips')).status,401);
  assert.equal((await fetch(base+'/me/trips',{headers:{Authorization:'Bearer '+f.token}})).status,409);
  const {requestId}=await (await get('/itineraries/request-id')).json();
  // Exercise the real request builder, not a hand-written body that the UI cannot emit.
  const at=Date.parse('2026-12-15T10:00:00Z');
  const input=newTripForm.buildRequest({...newTripForm.initialForm(at),destination:'مدريد',
   startDate:'2026-12-22',days:2,adults:2,children:0,basePlace:'مبيت اصطناعي',zone:'Europe/Madrid',
   mode:'walk',start:'09:00',end:'19:00',interests:['culture'],pace:'full',
   fixed:[{date:'2026-12-22',title:'جولة القصر الملكي',place:'جولة القصر الملكي',start:'14:30',duration:'90'}],
   consent:true},requestId,at);
  assert.deepEqual(input.travelers,{adults:2,children:0});
  assert.equal(input.activityPreferences.maxDailyActivities,5);
  const jobs='/itineraries/jobs',draft='/itineraries/'+requestId;
  assert.equal((await post(jobs,{...input,destination:'different'})).status,400);
  assert.equal((await post(jobs,{...input,travelers:{adults:3,children:0}})).status,400);
  assert.equal((await post(jobs,{...input,activityPreferences:{...input.activityPreferences,maxDailyActivities:4}})).status,400);
  assert.equal(f.generationCalls(),0);
  assert.equal((await post(jobs,input)).status,200);
  const view=await (await get(draft)).json();
  assert.equal(view.referencePlan.days[0].visits.find(v=>v.kind==='protected').start,870);
  assert.equal(view.referencePlan.days[1].visits[0].start,600);
  assert.equal(view.canApprove,false);assert.equal(view.canSaveDraft,true);
  assert.equal(view.referencePlan.days[0].legs.find(l=>l.status==='unverified').reason,'missing_timing');
  const body={saveMode:'draft',baseRevision:1,acceptTentativeActivities:true};
  const res=await post(draft+'/approve',body);assert.equal(res.status,201);
  const receipt=await res.json();
  assert.deepEqual(await (await post(draft+'/approve',body)).json(),receipt);
  const trips=(await (await get('/me/trips')).json()).trips;
  assert.equal(trips.length,1);assert.equal(trips[0].readiness,'draft');
  assert.deepEqual((await (await get('/trips/'+receipt.trip.id+'/model')).json()).referencePlan,view.referencePlan);
  assert.equal((await (await post(jobs,input)).json()).status,'saved');
  assert.equal(f.generationCalls(),1);
 }finally{await new Promise(resolve=>{f.server.close(resolve);f.server.closeAllConnections()})}
});
test('partial reference CLI is opt-in and incompatible fixture modes are rejected',()=>{
 const script=new URL('../scripts/device-fixture.mjs',import.meta.url);
 const result=spawnSync(process.execPath,[fileURLToPath(script),'--reference-partial','--addresses'],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.throws(()=>createFixtureServer({referencePartial:true}),{code:'FIXTURE_GENERATION_STRATEGY_INVALID'});
 assert.throws(()=>createFixtureServer({generationStrategy:'reference_model',referencePartial:true,referenceReplay:{}}),{code:'FIXTURE_GENERATION_STRATEGY_INVALID'});
 assert.throws(()=>createFixtureServer({generationStrategy:'reference_model',referencePartial:true,bookingChanges:true}),{code:'FIXTURE_BOOKING_MODE_INVALID'});
});
