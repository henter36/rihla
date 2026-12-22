import test from 'node:test';
import {createServer} from 'node:http';
import {Socket} from 'node:net';
import {calibrationLoopback} from '../server/providers.mjs';
import {mkdtempSync,realpathSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {calibrationApproval} from '../server/reference-whole-pilot-approval.mjs';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createLiveCalibrationTest,createTravelerCalibration} from './helpers/traveler-calibration.mjs';
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
import {CALIBRATION_RUN,REHEARSAL,selectWholePilot} from '../server/reference-whole-pilot-selection.mjs';
import {wholePilotPreflight,runApprovedWholePilotFromWeb} from '../server/reference-whole-pilot-runner.mjs';

test('CAL-03 cannot select a live transport or use an earlier live approval',async()=>{
 const env={RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only'};
 assert.throws(()=>selectWholePilot(env),{code:'PILOT_RUN_NOT_APPROVED'});
 env[REHEARSAL]=async()=>assert.fail('no dispatch');
 assert.throws(()=>selectWholePilot({...env,RIHLA_WHOLE_SOL_LIVE_WEB:'1'}),{code:'PILOT_RUN_NOT_APPROVED'});
 assert.throws(()=>createWholeReferenceOperatorServer({env}),{code:'REFERENCE_FIXTURE_INPUT_INVALID'});
 await assert.rejects(runApprovedWholePilotFromWeb(CALIBRATION_RUN,{env}),{code:'PILOT_RUN_NOT_APPROVED'});
});

async function ready(call,path,host){
 for(let i=0;i<100;i++){
  const job=await call(path);
  if(job.status==='draft_ready')return job;
  assert.equal(job.status,'running',JSON.stringify(host.pilotEvidence()));
  await sleep(15);
 }
 assert.fail('No draft');
}
for(const scenario of ['standard','excursion']){
test('CAL-03 uses operator claim, recovery and edit with one Madrid appointment: '+scenario,async t=>{
 const host=scenario==='standard'?createTravelerCalibration():createLiveCalibrationTest(scenario);
 t.after(()=>host.close());
 const base=await host.listen(),[owner]=host.accounts;
 const call=async(path,body,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{
   Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,200));
  return data;
 };
 assert.equal((await call('/health')).providerResponses,'operator-pilot-test');
 assert.equal((await fetch(base+'/me/trips')).status,401);
 const {requestId}=await call('/itineraries/request-id');
 assert.equal(requestId,host.input.requestId);
 const jobs='/itineraries/jobs',status=jobs+'/'+requestId,draft='/itineraries/'+requestId;
 await call(status,undefined,404);
 const body=structuredClone(host.input);
 delete body.originCountry;
 await call(jobs,{...body,fixedAppointments:[]},400);
 assert.equal(host.generationCalls(),0);
 await call(jobs,body,202);
 const {draftTripId}=await ready(call,status,host);
 assert.equal(host.pilotEvidence().recordedTransport,'injected_test');
 assert.equal((await call(draft)).journey.referencePlan.days[1].date,'2027-01-23');
 await call(draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,draftTripId);
 const trip='/trips/'+draftTripId,edit=trip+'/reference-visit-edit/';
 const read=async()=>(await call(trip+'/model')).journey.referencePlan.days[1].visits;
 const [visit,fixed]=await read();
 assert.equal(visit.start,600);
 assert.equal(fixed.start,900);
 assert.equal(fixed.place.name,'متحف برادو');
 const command={baseRevision:2,activityId:visit.id,proposedStart:720};
 const {previewFingerprint}=await call(edit+'preview',command);
 await call(edit+'approve',{...command,previewFingerprint});
 const [moved,protectedVisit]=await read();
 assert.equal(moved.start,720);
 assert.deepEqual(protectedVisit,fixed);
 assert.equal((await call(status)).status,'saved');
 assert.equal(host.generationCalls(),1);
 if(scenario==='excursion'){
  const {journey}=await call(trip+'/model');
  assert.equal(journey.travelSegments.length,4);
  assert.equal(journey.travelSegments[2].departAt,null);
  assert.equal(journey.referencePlan.days[0].legs[0].toId,journey.lodging[0].chosenOptionId);
  assert.equal(journey.dayBindings[2].lodgingGroupId,journey.lodging[0].id);
 }
});
}

for(const [scenario,reason] of Object.entries({success:null,moved:'fixed_changed',missing:'missing_leg',timeout:'timeout'})){
 test('CAL-03 isolated operator web '+scenario,async t=>{
  const host=createLiveCalibrationTest(scenario);
  t.after(()=>host.close());
  let base=await host.listen(),[owner]=host.accounts;
  const jobs='/itineraries/jobs',status=jobs+'/'+host.input.requestId;
  async function call(path,body){
   const r=await fetch(base+path,{method:body?'POST':'GET',headers:{
    Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   return r.json();
  }
  const health=await call('/health');
  assert.equal(health.liveCalibrationRun,CALIBRATION_RUN);
  assert.equal(health.openaiConfigured,false);
  assert.equal(health.database,'persistent_sqlite');
  assert.equal((await fetch(base+status)).status,401);
  const body=structuredClone(host.input);
  delete body.originCountry;
  await call(jobs,body);
  let job=await call(status);
  for(let n=0;n<100&&job.status==='running';n++){await sleep(15);job=await call(status)}
  assert.deepEqual(await call(jobs,body),job);
  assert.equal(host.generationCalls(),1);
  const previous=owner;
  ({base,owner}=await host.restart());
  assert.equal((await fetch(base+status,{headers:{Authorization:'Bearer '+previous.token}})).status,401);
  assert.deepEqual(await call(status),job);
  assert.deepEqual(await call(jobs,body),job);
  assert.equal(host.generationCalls(),1);
  if(!reason){assert.equal(job.status,'draft_ready');return}
  assert.equal(job.status,scenario==='timeout'?'unknown_outcome':'unavailable');
  assert.equal(job.review?.reason,reason);
  assert.equal(job.review.days.length,scenario==='timeout'?0:4);
  if(scenario==='moved')assert.equal(job.review.days[1].visits[1].start,930);
  assert.equal(job.draftTripId,undefined);
  assert.ok((await call('/itineraries/'+host.input.requestId+'/approve',
   {baseRevision:1,saveMode:'planning',acceptTentativeActivities:true})).error);
  assert.equal((await call('/me/trips')).trips.length,0);
  assert.equal(host.generationCalls(),1);
 });
}

test('CAL-03 uses only matching, current, isolated receipts and cannot promote a test receipt',t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'cal03-check-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const transport=async()=>assert.fail('unexpected transport');
 const env={RIHLA_REFERENCE_PILOT:'1',RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1',
  RIHLA_REFERENCE_PILOT_DIR:directory,RIHLA_USAGE_DB:join(directory,'CAL03.usage.sqlite'),
  RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,
  RIHLA_CAL03_WEB:CALIBRATION_RUN,OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:transport};
 const preflight=wholePilotPreflight(env);
 assert.equal(preflight.plan.settings.timeoutMs,420000);
 const receipt={version:1,scope:'cal03_injected_test',runId:CALIBRATION_RUN,
  requestId:'33333333-3333-4333-8333-333333333333',model:env.RIHLA_PLAN_MODEL,
  requestFingerprint:preflight.requestFingerprint,timeoutMs:420000,attempts:1,
  usageDatabase:env.RIHLA_USAGE_DB,approvedAt:100,expiresAt:500,decisionRef:'test'};
 const check=(patch={})=>{
  writeFileSync(join(directory,CALIBRATION_RUN+'.test.json'),JSON.stringify({...receipt,...patch}),{mode:0o600});
  return calibrationApproval(env,preflight,transport,250);
 };
 for(const patch of [{requestFingerprint:'invalid'},{requestId:'wrong'},{attempts:2},{expiresAt:250},
  {timeoutMs:240000},{approvedAt:300},{model:'other'},{usageDatabase:'other'},{runId:'other'}]){
  assert.equal(check(patch),null);
 }
 assert.ok(check());
 const liveEnv={...env,OPENAI_API_KEY:'invalid-for-production'};
 delete liveEnv[REHEARSAL];
 assert.throws(()=>createWholeReferenceOperatorServer({env:liveEnv}),{code:'PILOT_OWNER_APPROVAL_REQUIRED'});
 symlinkSync('other-ledger',env.RIHLA_USAGE_DB);
 assert.equal(check(),null);
});
test('CAL-03 holds identical requests beyond five minutes including the entire transport deadline',t=>{
 const directory=mkdtempSync(join(tmpdir(),'cal03-hold-'));
 const db=openUsageLedger(join(directory,'usage.sqlite'));
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})});
 const reserve=now=>db.reserve('openai','discovery',2,now,'test-only',480000);
 reserve(0);
 for(const at of [300001,420000,479999])assert.throws(()=>reserve(at),{code:'PROVIDER_DUPLICATE_IN_FLIGHT'});
});

test('an expired receipt without a claim and matching report cannot open a session',async t=>{
 const host=createLiveCalibrationTest();
 t.after(()=>host.close());
 await assert.rejects(host.restart({expired:true}),{code:'PILOT_OWNER_APPROVAL_REQUIRED'});
 assert.equal(host.generationCalls(),0);
});
for(const scenario of ['draft','expired','saved','moved','timeout','headers']){
 test('expired CAL-03 receipt restores only authenticated reads: '+scenario,async t=>{
  const host=createLiveCalibrationTest(['moved','timeout','headers'].includes(scenario)?scenario:'success');
  t.after(()=>host.close());
  let base=await host.listen(),[owner]=host.accounts;
  async function call(path,body,expected=200){
   const r=await fetch(base+path,{method:body?'POST':'GET',headers:{
    Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
   const value=await r.json();
   assert.equal(r.status,expected,JSON.stringify(value).slice(0,100));
   return value;
  }
  const body=structuredClone(host.input),jobs='/itineraries/jobs';
  const status=jobs+'/'+body.requestId,draft='/itineraries/'+body.requestId;
  const approval={baseRevision:1,saveMode:'planning',acceptTentativeActivities:true};
  delete body.originCountry;
  await call(jobs,body,202);
  let job=await call(status);
  for(let n=0;n<100&&job.status==='running';n++){await sleep(15);job=await call(status)}
  assert.notEqual(job.status,'running');
  if(scenario==='headers')assert.equal(job.review.reason,'timeout');
  if(scenario==='saved'){
   await call(draft);
   await call(draft+'/approve',approval,201);
   job=await call(status);
  }
  const next=await host.restart({expired:true,listen:false,expireDraft:scenario==='expired'});
  base=await next.listen();
  await call(status,undefined,401);
  [owner]=next.accounts;
  const health=await call('/health');
  assert.equal(health.calibrationReadOnly,true);
  assert.equal(health.openaiConfigured,false);
  assert.equal((await call('/itineraries/request-id')).requestId,body.requestId);
  const restored=await call(status);
  if(scenario==='expired')assert.equal(restored.review.reason,'expired_approval');
  else assert.deepEqual(restored,job);
  if(scenario==='draft')assert.equal((await call(draft)).canApprove,false);
  const trip='/trips/'+(job.savedTripId??body.requestId);
  if(scenario==='saved'){
   assert.equal((await call('/me/trips')).trips[0].id,job.savedTripId);
   assert.equal((await call(trip+'/model')).id,job.savedTripId);
  }
  await call(jobs,body,403);
  await call(draft+'/approve',approval,403);
  for(const action of ['preview','approve'])await call(trip+'/reference-visit-edit/'+action,{},403);
  assert.deepEqual(await call(status),restored);
  assert.equal(host.generationCalls(),1);
 });
}

test('native CAL-03 HTTP waits past the scaled 300s mark, aborts at its deadline and never follows redirects',async t=>{
 let calls=0;
 const server=createServer((req,res)=>{
  calls++;
  assert.equal(req.method,'POST');
  assert.equal(req.headers.authorization,undefined);
  req.resume();
  if(calls===1){
   setTimeout(()=>res.end('{"ok":true}'),330);
  }else if(calls===3){
   res.writeHead(307,{Location:'/another'});
   res.end();
  }else if(calls===4){
   res.writeHead(200);
   res.write('{');
  }
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>server.close());
 const {port}=server.address();
 let outcome;
 const run=ms=>calibrationLoopback(port,ms,diagnostic=>{outcome=diagnostic.outcome});
 assert.deepEqual(await run(420),{ok:true});
 assert.equal(outcome,'response_received');
 await assert.rejects(run(100),{code:'PROVIDER_UNAVAILABLE'});
 assert.equal(outcome,'rihla_timeout');
 await assert.rejects(run(500),{code:'PROVIDER_ERROR'});
 assert.equal(outcome,'provider_http_error');
 await assert.rejects(run(100),{code:'PROVIDER_ERROR'});
 assert.equal(outcome,'rihla_timeout');
 assert.equal(calls,4);
});
test('CAL-03 direct client keeps the silent connection alive while the plan is prepared',async t=>{
 const server=createServer((_req,res)=>res.end('{"ok":true}'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const keepAlive=t.mock.method(Socket.prototype,'setKeepAlive');
 assert.deepEqual(await calibrationLoopback(server.address().port,5000,()=>{}),{ok:true});
 assert.ok(keepAlive.mock.calls.some(({arguments:[enabled,delay]})=>enabled===true&&delay===30000));
});
