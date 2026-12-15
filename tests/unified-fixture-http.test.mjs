import {flexibleFixtureAccess} from '../server/unified-flexible-fixture-store.mjs';
import {createServer} from 'node:http';
import {dayEditFixture} from '../server/unified-day-edit-fixture.mjs';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createUnifiedFixtureHttp} from '../server/unified-fixture-http.mjs';
import {assertSchema} from './contract-response-check.mjs';

import {setup,sample,prefix,madridSevillaScenario} from './unified-http-setup.mjs';
test('five proposed HTTP operations execute through the attempt ledger and saved owner record',async t=>{
 const f=await setup(t),a=await f.open('fixture-A');
 assert.deepEqual(await a('/trips'),{status:200,body:{trips:[]}});
 assert.deepEqual(await a('/recover',sample.request),{status:404,body:{error:'NOT_FOUND'}});
 const started=await a('/requests',sample.request);
 assert.equal(started.status,200);
 const draft=started.body;
 assertSchema('UnifiedTripFixtureAttemptProposed',draft);
 assert.equal(draft.status,'draft_ready');
 assert.deepEqual(await a('/recover',sample.request),started);
 const save={...sample.save,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision};
 const saved=await a('/save',save);
 assert.equal(saved.status,200);
 assertSchema('UnifiedTripSavedProposed',saved.body);
 assert.equal(saved.body.id,draft.tripId);
 assert.deepEqual(await a('/save',save),saved);
 assert.deepEqual(await a('/trips/'+draft.tripId),saved);
 const list=await a('/trips');
 assertSchema('UnifiedTripFixtureListProposed',list.body);
 assert.deepEqual(list.body.trips,[{id:draft.tripId,revision:1,kind:'flexible',
  destination:saved.body.context.destination,timing:saved.body.timing}]);
 assert.deepEqual((await a('/recover',sample.request)).body,{requestId:sample.request.requestId,status:'saved',tripId:draft.tripId,outcome:null});
 assert.equal(f.calls(),1);
 assert.ok(!JSON.stringify(saved.body).includes(sample.request.authorizationRef));
 const b=await f.open('fixture-B');
 assert.deepEqual(await b('/trips/'+draft.tripId),{status:404,body:{error:'NOT_FOUND'}});
 assert.deepEqual(await b('/trips'),{status:200,body:{trips:[]}});
 assert.deepEqual(await b('/save',save),{status:409,body:{error:'REQUEST_CONFLICT'}});
});
test('invalid, unauthorized, stale and unsupported operations return closed errors without dispatch',async t=>{
 const f=await setup(t),a=await f.open('fixture-A');
 assert.deepEqual(await a('/requests',{...sample.request,secret:'private'}),{status:400,body:{error:'INVALID_REQUEST'}});
 assert.deepEqual(await a('/requests',{...sample.request,authorizationRef:'invented'}),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.deepEqual(await a('/bookings',{}),{status:404,body:{error:'NOT_FOUND'}});
 assert.equal(f.calls(),0);
 const {body:draft}=await a('/requests',sample.request);
 const save={...sample.save,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision};
 f.trusted.request.context.messages=[{text:'Changed synthetic context'}];
 assert.deepEqual(await a('/requests',f.trusted.request),{status:409,body:{error:'REQUEST_CONFLICT'}});
 f.trusted.request=structuredClone(sample.request);
 f.deny();
 assert.deepEqual(await a('/save',save),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 f.logout();
 assert.deepEqual(await a('/trips'),{status:401,body:{error:'SESSION_NOT_LIVE'}});
 assert.equal(f.calls(),1);
 assert.throws(()=>createUnifiedFixtureHttp({...f.config,ownerId:'fixture-A',referenceFixtures:false}),{code:'FIXTURE_ACCESS_REQUIRED'});
});

test('device fixture requires independent operator scenario and the authenticated test session',async t=>{
 const {createFixtureServer}=await import('../server/device-fixture.mjs');
 const scenario={request:structuredClone(sample.request),model:{schemaVersion:1,result:'flexible',
  plan:structuredClone(sample.draftReady.outcome.plan),uncertainties:[],question:null}};
 assert.throws(()=>createFixtureServer({generationStrategy:'unified_fixture'}),{code:'FIXTURE_GENERATION_STRATEGY_INVALID'});
 assert.throws(()=>createFixtureServer({unifiedScenario:scenario}),{code:'FIXTURE_GENERATION_STRATEGY_INVALID'});
 assert.throws(()=>createFixtureServer({generationStrategy:'unified_fixture',unifiedScenario:scenario,bookingChanges:true}),{code:'FIXTURE_BOOKING_MODE_INVALID'});
 const f=createFixtureServer({generationStrategy:'unified_fixture',unifiedScenario:scenario});
 await new Promise(resolve=>f.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const base='http://127.0.0.1:'+f.server.address().port;
 const call=async (path,body,token=f.token)=>{
  const r=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,
   'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  assert.equal(r.headers.get('cache-control'),'no-store');
  return {status:r.status,body:await r.json()};
 };
 assert.equal((await call('/health')).body.generationStrategy,'unified_fixture');
 assert.deepEqual(await call('/trips'),{status:200,body:[]});
 assert.deepEqual(await call('/me/trips'),{status:200,body:{trips:[]}});
 assert.deepEqual(await call('/me/trips',undefined,'bad'),{status:401,body:{error:'SESSION_NOT_LIVE'}});
 const req={...sample.request,requestId:'f1234567-1234-4123-8123-123456789abc'};
 assert.deepEqual(await call(prefix+'/requests',req,'bad'),{status:401,body:{error:'SESSION_NOT_LIVE'}});
 assert.deepEqual(await call(prefix+'/requests',{...req,authorizationRef:'consent:invented'}),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 // Mutating the operator's object after startup cannot grant new permission.
 scenario.request.context.destination.value='changed';
 assert.deepEqual(await call(prefix+'/requests',{...req,context:scenario.request.context}),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 const ready=await call(prefix+'/requests',req);
 assert.equal(ready.status,200);
 assertSchema('UnifiedTripFixtureAttemptProposed',ready.body);
 const draft=ready.body;
 const saved=await call(prefix+'/save',{...sample.save,requestId:req.requestId,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision});
 assert.equal(saved.status,200);
 assert.deepEqual(await call(prefix+'/trips/'+draft.tripId),saved);
 assert.equal((await call(prefix+'/trips')).body.trips.length,1);
 assert.deepEqual(await call('/payments',{}),{status:404,body:{error:'NOT_FOUND'}});
});

test('v28 device host preserves suggested dates, daily plan and group estimate through all five HTTP operations',async t=>{
 const {createFixtureServer}=await import('../server/device-fixture.mjs');
 const {request,model,v28}=madridSevillaScenario();
 const f=createFixtureServer({generationStrategy:'unified_fixture',unifiedScenario:{request,model}});
 await new Promise(resolve=>f.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const {default:apiSource}=await import('../mobile/ui/api-source.cjs');
 const source=apiSource.createApiSource({base:'http://127.0.0.1:'+f.server.address().port,token:f.token,
  fetcher:async(url,options)=>{
   const res=await fetch(url,options);
   assert.equal(res.headers.get('cache-control'),'no-store');
   return res;
  }});
 const api=fx.fixtureApi(source);
 const draft=await api.start(v28.request);
 assertSchema('UnifiedTripFixtureAttemptProposed',draft);
 const result=draft.outcome.plan;
 assert.deepEqual(result.suggestedDates,v28.draftReady.outcome.plan.suggestedDates);
 assert.equal(result.suggestedProgram.days.length,4);
 assert.equal(result.estimatedCost.unit,'party');
 const view=fx.attemptView(draft,v28.request.requestId);
 assert.equal(view.kind,'plan');
 assert.equal(view.view.suggested.range,'22 – 25 ديسمبر');
 assert.equal(view.view.program.days.length,4);
 assert.match(view.view.cost.text,/للمجموعة/);
 assert.deepEqual(await api.recover(v28.request),draft);
 const saved=await api.save(view.save);
 assertSchema('UnifiedTripSavedProposed',saved);
 assert.deepEqual(saved.timing,v28.request.timing);
 assert.deepEqual(saved.plan,result);
 assert.deepEqual(await api.read(draft.tripId),saved);
 const list=await api.list();
 assertSchema('UnifiedTripFixtureListProposed',list);
 assert.deepEqual(list.trips[0].suggestedDates,result.suggestedDates);
 assert.deepEqual(list.trips[0].timing,v28.request.timing);
 assert.match(fx.savedList(list)[0].text,/تواريخ مقترحة/);
 assert.deepEqual(fx.savedView(saved).plan,view.view);
 assert.deepEqual(await api.save(view.save),saved);
 assert.deepEqual(await api.recover(v28.request),{requestId:v28.request.requestId,status:'saved',tripId:saved.id,outcome:null});
});

test('operator v28 scenario matches the actual traveler request and consent builder before network use',async t=>{
 const {default:tr}=await import('../mobile/ui/trip-request-model.cjs');
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const {default:apiSource}=await import('../mobile/ui/api-source.cjs');
 const {createFixtureServer}=await import('../server/device-fixture.mjs');
 const scenario=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8'));
 const now=Date.parse('2026-12-14T08:00:00Z');
 let req=tr.newRequest({id:'synthetic-ui-acceptance',now});
 for(const [key,value] of Object.entries({destination:'مدريد وإشبيلية',origin:'الرياض',adults:2,children:1})){
  req=tr.setField(req,key,value);
 }
 const rid=fx.newRequestId();
 assert.equal(fx.requestBody(req,null,rid).ok,false);
 req=tr.grantConsent(req,null,now);
 const approved=fx.requestBody(req,null,rid);
 assert.equal(approved.ok,true);
 // The scenario is a checked-in operator input, not constructed from an incoming HTTP body.
 assert.deepEqual(approved.body,{...scenario.request,requestId:rid});
 const f=createFixtureServer({generationStrategy:'unified_fixture',unifiedScenario:scenario});
 await new Promise(resolve=>f.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const api=fx.fixtureApi(apiSource.createApiSource({base:'http://127.0.0.1:'+f.server.address().port,token:f.token}));
 const changed=tr.setField(req,'destination','غرناطة');
 assert.equal(fx.requestBody(changed,null,rid).ok,false);
 const newConsent=fx.requestBody(tr.grantConsent(changed,null,now),null,rid);
 assert.equal(newConsent.ok,true);
 await assert.rejects(api.start(newConsent.body),{status:403,code:'CONTEXT_NOT_AUTHORIZED'});
 const ready=await api.start(approved.body);
 const view=fx.attemptView(ready,rid);
 assert.equal(view.kind,'plan');
 assert.equal(view.view.program.days.length,4);
 const saved=await api.save(view.save);
 assert.deepEqual(await api.read(saved.id),saved);
 assert.deepEqual(saved.timing,approved.body.timing);
 assert.ok(!JSON.stringify(saved).includes(approved.body.authorizationRef));
 assert.equal(fx.savedList(await api.list())[0].id,saved.id);
});

test('lost HTTP connection while generation is in progress is recoverable without another dispatch',{timeout:15000},async t=>{
 const f=await setup(t),original=f.config.fetcher;
 let dispatches=0,notifyStarted,release;
 const started=new Promise(resolve=>{notifyStarted=resolve});
 const gate=new Promise(resolve=>{release=resolve});
 f.config.fetcher=async(...args)=>{
  dispatches++;notifyStarted();
  await gate;
  return original(...args);
 };
 const a=await f.open('fixture-A'),controller=new AbortController();
 const first=a('/requests',sample.request,controller.signal);
 const lost=assert.rejects(first,{name:'AbortError'});
 try{
  await started;
  controller.abort();
  await lost;
  const pending={status:200,body:{requestId:sample.request.requestId,status:'unknown_outcome',tripId:null,outcome:null}};
  assert.deepEqual(await a('/recover',sample.request),pending);
  assert.deepEqual(await a('/requests',sample.request),pending);
  assert.equal(dispatches,1);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 }finally{
  controller.abort();release();
 }
 // Poll only the existing recover operation. Never dispatch a new request
 // because the browser stopped waiting for the original HTTP response.
 let ready;
 for(let i=0;i<100;i++){
  ready=await a('/recover',sample.request);
  if(ready.body.status==='draft_ready'){break}
  assert.equal(ready.body.status,'unknown_outcome');
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.equal(ready.body.status,'draft_ready');
 assertSchema('UnifiedTripFixtureAttemptProposed',ready.body);
 const save={...sample.save,draftId:ready.body.outcome.draftId,resultRevision:ready.body.outcome.revision};
 const saved=await a('/save',save);
 assert.equal(saved.status,200);
 assert.deepEqual(await a('/save',save),saved);
 assert.deepEqual(await a('/trips/'+saved.body.id),saved);
 assert.deepEqual(await a('/recover',sample.request),{status:200,body:{requestId:sample.request.requestId,status:'saved',tripId:saved.body.id,outcome:null}});
 assert.equal(dispatches,1);
 assert.equal(f.calls(),1);
 assert.equal((await a('/trips')).body.trips.length,1);
});

test('withdrawn context during a synthetic model call prevents publication and another dispatch',{timeout:15000},async t=>{
 const f=await setup(t),original=f.config.fetcher;
 let notify,release;
 const started=new Promise(resolve=>{notify=resolve});
 const gate=new Promise(resolve=>{release=resolve});
 f.config.fetcher=async(...args)=>{
  notify();await gate;return original(...args);
 };
 const a=await f.open('fixture-A');
 const pending=a('/requests',sample.request);
 try{
  await started;
  f.deny();
 }finally{release()}
 assert.deepEqual(await pending,{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 assert.deepEqual(await a('/recover',sample.request),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.deepEqual(await a('/requests',sample.request),{status:403,body:{error:'CONTEXT_NOT_AUTHORIZED'}});
 assert.equal(f.calls(),1);
});

test('application transport recovers a committed save whose successful reply was lost',async t=>{
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const {default:apiSource}=await import('../mobile/ui/api-source.cjs');
 const {createFixtureServer}=await import('../server/device-fixture.mjs');
 const scenario=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8'));
 const f=createFixtureServer({generationStrategy:'unified_fixture',unifiedScenario:scenario});
 await new Promise(resolve=>f.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 let starts=0,saves=0,lost=false;
 const api=fx.fixtureApi(apiSource.createApiSource({base:'http://127.0.0.1:'+f.server.address().port,token:f.token,
  fetcher:async(url,options)=>{
   if(url.endsWith('/requests'))starts++;
   const res=await fetch(url,options);
   if(url.endsWith('/save')){
    saves++;
    if(!lost){
     // Commit is confirmed by the real HTTP response before it is discarded.
     assert.equal(res.status,200);
     await res.arrayBuffer();lost=true;
     throw new Error('synthetic lost response after committed save');
    }
   }
   return res;
  }}));
 const draft=await api.start(scenario.request);
 const view=fx.attemptView(draft,scenario.request.requestId);
 assert.equal(view.kind,'plan');
 await assert.rejects(api.save(view.save),{status:0,offline:true});
 assert.equal(lost,true);
 const recovered=await api.recover(scenario.request);
 assert.equal(recovered.status,'saved');
 assert.equal(recovered.tripId,draft.tripId);
 const stored=await api.read(recovered.tripId);
 assert.deepEqual(stored.plan,draft.outcome.plan);
 assert.equal((await api.list()).trips.length,1);
 assert.equal(starts,1);
 assert.equal(saves,1);
});

test('v28 edit: recover, save and reopen a flat program using the actual HTTP reader',async t=>{
 const scenario=madridSevillaScenario();
 const f=await setup(t,scenario);
 const ownerId='fixture-A';
 const a=await f.open(ownerId);
 const {default:fx}=await import('../mobile/ui/unified-fixture-client.cjs');
 const draft=await a('/requests',scenario.request);
 assert.equal(draft.status,200);
 assert.deepEqual(await a('/recover',scenario.request),draft);
 const {save}=fx.attemptView(draft.body,scenario.request.requestId);
 const first=await a('/save',save);
 assert.equal(first.status,200);
 const trip=first.body;
 const day=trip.plan.suggestedProgram.days[1];
 const request={requestId:randomUUID(),tripId:trip.id,baseRevision:trip.revision,dayId:day.id,
  change:{kind:'replace',visitId:day.visits[0].id,reason:'rain'}};
 const tasks=[];
 function model(task){
  tasks.push(structuredClone(task));
  const visit=task.day.visits[0];
  visit.id='indoor-v28';
  visit.title='معرض تجريبي في مدريد';
  visit.place.name=visit.title;
  task.day.legs[0].toId=visit.id;
  task.day.legs[1].fromId=visit.id;
  return task.day;
 }
 const edit=()=>dayEditFixture(f.db,{ownerId,clock:f.config.clock,authorize:f.config.scope.authorized,
  protectedContext:()=>JSON.stringify(f.trusted),syntheticModel:model});
 const stay={...request,requestId:randomUUID(),change:{kind:'change_lodging',lodgingGroupId:'missing',optionId:'unknown'}};
 const blocked=await edit().propose(stay);
 assert.equal(blocked.status,'blocked');
 assert.match(blocked.reason,/مبيت/);
 assert.deepEqual(await edit().propose(stay),blocked);
 assert.equal(tasks.length,0);
 assert.deepEqual(await a('/trips/'+trip.id),first);
 const preview=await edit().propose(request);
 assert.equal(preview.status,'ready');
 assert.deepEqual(tasks[0].travelers,{adults:2,children:1});
 assert.equal(tasks[0].dates,'suggestion');
 assert.deepEqual(await edit().propose(request),preview);
 const path='/trips/'+trip.id;
 assert.deepEqual(await a(path),first);
 const {tripId,dayId,requestId,baseRevision}=request;
 const decision={tripId,dayId,requestId,baseRevision,previewId:preview.previewId,decisionId:randomUUID(),decision:'approve'};
 const receipt=edit().decide(decision);
 assert.deepEqual(edit().decide(decision),receipt);
 const reopen=await f.open(ownerId);
 const saved=await reopen(path);
 assert.equal(saved.status,200);
 const expected=structuredClone(trip.plan.suggestedProgram.days);
 expected[1]=preview.days[0];
 assert.deepEqual(saved.body.plan.suggestedProgram.days,expected);
 assert.deepEqual(saved.body.timing,trip.timing);
 const view=fx.savedView(saved.body);
 assert.equal(view.plan.cost,null);
 assert.match(JSON.stringify(view.plan.program.days[1]),/معرض تجريبي/);
 const list=(await reopen('/trips')).body;
 assert.equal(list.trips.length,1);
 assert.equal(list.trips[0].revision,trip.revision+1);
 assert.match(fx.savedList(list)[0].text,/تواريخ مقترحة/);
 assert.deepEqual(await reopen('/save',save),saved);
 assert.equal((await (await f.open('fixture-B'))(path)).status,404);
 assert.equal(f.calls(),1);
 assert.equal(tasks.length,1);
});

async function pendingSave(t){
 const f=await setup(t),api=await f.open('fixture-A');
 const {body:draft}=await api('/requests',sample.request);
 const save={...sample.save,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision};
 return {f,api,save,draft};
}

for(const [label,change] of [
 ['missing trip','DELETE FROM owned_trips'],
 ['foreign trip',"UPDATE owned_trips SET owner_id='fixture-B'"],
 ['wrong request',"UPDATE owned_trips SET body=json_set(body,'$.trip.requestId','00000000-0000-4000-8000-000000000099')"],
 ['changed context',"UPDATE owned_trips SET body=json_set(body,'$.trip.context.destination.value','different')"],
 ['damaged content',"UPDATE owned_trips SET body=json_remove(body,'$.trip.context')"],
 ['stale revision','UPDATE owned_trips SET revision=revision+1']
]){
 test('lost save response cannot produce false success on '+label,async t=>{
  const {f,api,save}=await pendingSave(t);
  assert.equal((await api('/save',save)).status,200);
  f.db.exec(change);
  const reopen=await f.open('fixture-A');
  for(const path of ['/recover','/requests','/save']){
   const result=await reopen(path,path==='/save'?save:sample.request);
   assert.deepEqual(result,{status:409,body:{error:'REQUEST_CONFLICT'}});
  }
  assert.equal(f.calls(),1);
 });
}

test('invalid saved shape never consumes the only draft or commits a broken trip',async t=>{
 const {f,api,save,draft}=await pendingSave(t);
 const original=f.db.prepare('SELECT body FROM owned_generation_drafts').get().body;
 f.db.exec("UPDATE owned_generation_drafts SET body=json_set(body,'$.outcome.uncertainties',json('[123]'))");
 assert.equal((await api('/save',save)).status,503);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM owned_trips').get().n,0);
 assert.equal(f.db.prepare('SELECT status FROM owned_attempts').get().status,'draft_ready');
 assert.equal(f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(original).changes,1);
 assert.deepEqual((await api('/recover',sample.request)).body,draft);
 assert.equal((await api('/save',save)).status,200);
 assert.equal(f.calls(),1);
});

test('disconnect after commit reopens the same trip across concurrent save retries',async t=>{
 const {f,save,draft}=await pendingSave(t);
 const handler=createUnifiedFixtureHttp({...f.config,ownerId:'fixture-A'});
 let committed=false;
 const server=createServer((req,res)=>{
  // Drop the actual loopback connection at the HTTP response boundary.
  res.end=()=>{
   committed=f.db.prepare('SELECT status FROM owned_attempts').get().status==='saved';
   res.destroy();
   return res;
  };
  return handler(req,res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+prefix+'/save';
 await assert.rejects(fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(save)}),TypeError);
 assert.equal(committed,true);
 const reopen=await f.open('fixture-A');
 const recovered=await reopen('/recover',sample.request);
 assert.equal(recovered.body.status,'saved');
 assert.equal(recovered.body.tripId,draft.tripId);
 const current=await reopen('/trips/'+draft.tripId);
 assert.equal(current.status,200);
 const retries=await Promise.all([reopen('/save',save),reopen('/save',save)]);
 assert.deepEqual(retries,[current,current]);
 assert.equal((await reopen('/trips')).body.trips.length,1);
 assert.equal(f.calls(),1);
});

test('the original plan request recovers its dated trip without replaying a stale write',async t=>{
 const {f,api,save}=await pendingSave(t);
 const {body:current}=await api('/save',save);
 const {preview,conversion,approve}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
 const ownerId='fixture-A',clock=f.config.clock,expires=clock()+60000;
 const binding={tripId:current.id,draftId:current.draftId,baseRevision:current.revision};
 Object.assign(conversion,binding);
 Object.assign(preview,binding);
 Object.assign(approve,{tripId:current.id,baseRevision:current.revision});
 f.db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
  .run(ownerId,conversion.requestId,clock(),'conversion',current.id,current.revision,expires);
 f.db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)')
  .run(ownerId,conversion.requestId,expires,JSON.stringify({version:1,kind:'unified_conversion_fixture',baseSnapshot:current,conversion,preview}));
 const access=flexibleFixtureAccess(f.db,{ownerId,clock});
 const result=access.decideConversion(conversion.requestId,approve);
 assert.equal(result.trip.kind,'dated');
 assert.equal(result.trip.requestId,conversion.requestId);
 const reopen=await f.open(ownerId);
 const recovered={status:200,body:{status:'saved',requestId:save.requestId,tripId:current.id,outcome:null}};
 assert.deepEqual(await reopen('/recover',sample.request),recovered);
 assert.deepEqual(await reopen('/requests',sample.request),recovered);
 assert.equal((await reopen('/save',save)).status,409);
 assert.deepEqual(await reopen('/trips/'+current.id),{status:200,body:result.trip});
 assert.deepEqual(await reopen('/trips').then(r=>r.body.trips.map(s=>[s.id,s.kind,s.revision])),[[current.id,'dated',2]]);
 assert.deepEqual(access.decideConversion(conversion.requestId,approve),result);
 f.db.prepare('DELETE FROM owned_attempts WHERE id=?').run(conversion.requestId);
 assert.equal((await reopen('/recover',sample.request)).status,409);
 assert.equal(f.calls(),1);
});

test('published flexible draft rejects valid text substitution on recover and save',async t=>{
 const {f,api,save,draft}=await pendingSave(t);
 const original=f.db.prepare('SELECT body FROM owned_generation_drafts').get().body;
 const changed=JSON.parse(original);
 changed.outcome.uncertainties=['توقيت الزيارة يحتاج إلى مراجعة'];
 const replace=f.db.prepare('UPDATE owned_generation_drafts SET body=?');
 replace.run(JSON.stringify(changed));
 const recovered=await api('/recover',sample.request);
 const saved=await api('/save',save);
 const unavailable={status:503,body:{error:'FIXTURE_UNAVAILABLE'}};
 assert.deepEqual(recovered,unavailable);
 assert.deepEqual(saved,unavailable);
 assert.deepEqual((await api('/trips')).body.trips,[]);
 replace.run(original);
 assert.deepEqual((await api('/recover',sample.request)).body,draft);
 assert.equal((await api('/save',save)).status,200);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM flexible_fixture_publications').get().n,0);
 assert.equal(f.calls(),1);
});

test('missing flexible publication digest cannot be recreated from a draft',async t=>{
 const {f,api,save}=await pendingSave(t);
 f.db.exec('DELETE FROM flexible_fixture_publications');
 assert.equal((await api('/requests',sample.request)).status,503);
 assert.equal((await api('/save',save)).status,503);
 assert.equal(f.calls(),1);
});

test('publication failure rolls back draft and does not repeat generation',async t=>{
 const f=await setup(t),api=await f.open('fixture-A');
 f.db.exec("CREATE TRIGGER fail_publication BEFORE INSERT ON flexible_fixture_publications BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
 assert.equal((await api('/requests',sample.request)).status,503);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(f.db.prepare('SELECT status FROM owned_attempts').get().status,'started');
 assert.equal((await api('/requests',sample.request)).body.status,'unknown_outcome');
 assert.equal(f.calls(),1);
});
