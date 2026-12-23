import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync,writeFileSync,readdirSync,rmSync,mkdtempSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';
import {calibrationCase,calibrationRunIds} from '../server/reference-whole-calibration-cases.mjs';
import {calibrationStorage,selectWholePilot,REHEARSAL,CALIBRATION_RUN} from '../server/reference-whole-pilot-selection.mjs';
import {calibrationApproval} from '../server/reference-whole-pilot-approval.mjs';
import {wholePilotPreflight,runApprovedWholePilot} from '../server/reference-whole-pilot-runner.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {createCalibrationCaseTest,calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';
import {planCalibration} from '../scripts/research-calibration-preflight.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {meterProviderCall} from '../server/provider-meter.mjs';

const expectedDays=[4,6,5,8,3];
function artifactPair(host){
 const runId=host.env.RIHLA_WHOLE_PILOT_RUN;
 return [readFileSync(join(host.directory,runId+'.claim.json'),'utf8'),readFileSync(join(host.directory,runId+'.json'),'utf8')];
}
function client(base,owner){
 return async(path,body,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,400));
  return data;
 };
}
// Observe exactly one accepted upstream POST, then break the downstream
// socket before the traveler can see headers or a body.
async function loseReply(base,owner,path,body,status){
 const replies=[];
 const headers={Authorization:'Bearer '+owner.token,'Content-Type':'application/json'};
 const proxy=createServer(async(req,res)=>{
  try{
   const chunks=[];
   for await(const chunk of req)chunks.push(chunk);
   const upstream=await fetch(base+req.url,{method:req.method,headers,body:Buffer.concat(chunks)});
   replies.push([req.url,upstream.status]);
   await upstream.arrayBuffer();
   res.destroy();
  }catch(error){res.destroy(error)}
 });
 proxy.listen(0,'127.0.0.1');
 await once(proxy,'listening');
 try{
  const url='http://127.0.0.1:'+proxy.address().port+path;
  await assert.rejects(fetch(url,{method:'POST',headers,body:JSON.stringify(body)}),{name:'TypeError'});
  assert.deepEqual(replies,[[path,status]]);
 }finally{
  const closed=once(proxy,'close');
  proxy.close();proxy.closeAllConnections();await closed;
 }
}
async function settled(call,path){
 for(let i=0;i<150;i++){
  const value=await call(path);
  if(value.status!=='running')return value;
  await sleep(10);
 }
 assert.fail('Job did not settle');
}
function assertCaseInput(plan,row){
 const actual=JSON.parse(plan.requestBody.input);
 assert.equal(actual.origin,row.input.origin);
 assert.equal(actual.destination,row.input.destination);
 assert.deepEqual(actual.travelers,row.input.travelers);
 assert.deepEqual(actual.travelerScenario,row.scenario);
 assert.equal(plan.requestBody.model,'gpt-6.2-sol');
 assert.deepEqual(plan.requestBody.reasoning,{effort:'medium'});
 assert.equal(plan.requestBody.max_tool_calls,16);
 assert.equal(plan.requestBody.max_output_tokens,48000);
 assert.equal(plan.settings.timeoutMs,900000);
 assert.deepEqual(plan.requestBody.tools,[{type:'web_search',search_context_size:'high'}]);
 assert.equal(Object.hasOwn(actual.travelerScenario,'sources'),false);
 if(['05','07'].includes(row.number))assert.match(actual.travelerScenario.preferences,/الأوقات المدخلة ثابتة، استخدمها كما هي ولا تستبدلها بوقت رحلة منشورة/);
}
function assertCaseJourney(row,journey){
 assert.deepEqual(journey.travelers,row.input.travelers);
 assert.equal(journey.referencePlan.days[0].date,row.input.startDate);
 assert.equal(journey.referencePlan.days.at(-1).date,row.input.endDate);
 if(row.number==='04')assert.equal(journey.travelSegments.length,4);
 if(row.number==='06')assert.equal(journey.lodging[0].options[0].name,row.input.planning.basePlace);
 if(row.number==='07'){
  assert.equal(journey.travelSegments.length,4);
  assert.equal(journey.dayBindings[2].stopId,'day-trip');
  assert.equal(journey.dayBindings[2].lodgingGroupId,journey.lodging[0].id);
  assert.equal(journey.dayBindings.at(-1).stopId,'origin');
  assert.equal(journey.dayBindings.at(-1).lodgingGroupId,null);
  assert.equal(journey.referencePlan.days.at(-1).zone,'Asia/Riyadh');
  assert.equal(journey.travelSegments.at(-1).departAt,'2027-03-24T23:30:00+09:00');
 }
 if(row.number==='08')assert.ok(journey.travelSegments.every(segment=>segment.cost===null));
 const fixed=journey.referencePlan.days.flatMap(day=>day.visits.filter(v=>v.kind==='protected'));
 assert.equal(fixed.length,row.input.fixedAppointments?.length??0);
 if(fixed.length)assert.equal(fixed[0].start,row.input.fixedAppointments[0].start);
 return fixed;
}
for(const [i,runId] of calibrationRunIds.entries()){
 test(runId+' one free generation, lost response, restart, save, read and edit',async t=>{
  const row=calibrationCase(runId),host=createCalibrationCaseTest(runId);
  t.after(()=>host.close());
  const deadlines=[],timeout=AbortSignal.timeout;
  t.mock.method(AbortSignal,'timeout',ms=>{deadlines.push(ms);return timeout(ms)});
  const {plan}=wholePilotPreflight(host.env);
  assert.equal(plan.tripDays,expectedDays[i]);
  assertCaseInput(plan,row);
  const base=await host.listen(),[owner]=host.accounts,call=client(base,owner);
  const {requestId}=await call('/itineraries/request-id');
  assert.equal(requestId,row.requestId);
  assert.equal((await call('/health')).liveCalibrationRun,runId);
  const jobs='/itineraries/jobs',status=jobs+'/'+requestId,draft='/itineraries/'+requestId;
  const other=calibrationCase(calibrationRunIds[(i+1)%5]);
  await call(jobs,other.input,400);
  assert.equal(host.generationCalls(),0);
  // Lose proposal reply; status polling, never another paid operation.
  await loseReply(base,owner,jobs,host.input,202);
  const job=await settled(call,status);
  assert.equal(job.status,'draft_ready',JSON.stringify(host.pilotEvidence()));
  assert.equal(deadlines.filter(ms=>ms===900000).length,1);
  const pair=artifactPair(host);
  assert.ok(pair.every(text=>JSON.parse(text).requestId===requestId));
  assert.equal(replayWholeReferencePilot(...pair,{env:host.env}).result,'conditional_draft');
  assert.throws(()=>replayWholeReferencePilot(...pair,{env:{...host.env,RIHLA_WHOLE_PILOT_RUN:other.runId,RIHLA_CALIBRATION_WEB:other.runId}}));
  let connection=await host.restart();
  let recovered=client(connection.base,connection.owner);
  assert.deepEqual(await recovered(status),job);
  assert.deepEqual(await recovered(jobs,host.input),job);
  const view=await recovered(draft);
  assert.equal(view.journey.referencePlan.days.length,expectedDays[i]);
  const fixed=assertCaseJourney(row,view.journey);
  await loseReply(connection.base,connection.owner,draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
  connection=await host.restart();
  recovered=client(connection.base,connection.owner);
  const tripId=job.draftTripId;
  assert.equal((await recovered('/me/trips')).trips[0].id,tripId);
  const trip='/trips/'+tripId,edit=trip+'/reference-visit-edit/';
  const before=(await recovered(trip+'/model')).journey;
  const day=before.referencePlan.days[1],visit=day.visits.find(item=>item.kind==='place');
  const command={baseRevision:2,activityId:visit.id,proposedStart:720};
  const {previewFingerprint}=await recovered(edit+'preview',command);
  await loseReply(connection.base,connection.owner,edit+'approve',{...command,previewFingerprint},200);
  connection=await host.restart();
  recovered=client(connection.base,connection.owner);
  const record=await recovered(trip+'/model'),after=record.journey;
  assert.equal(record.revision,3);
  assert.equal(after.referencePlan.days[1].visits.find(item=>item.id===visit.id).start,720);
  assert.deepEqual(after.referencePlan.days.filter(item=>item.id!==day.id),before.referencePlan.days.filter(item=>item.id!==day.id));
  assert.deepEqual(after.travelSegments,before.travelSegments);
  assert.deepEqual(after.lodging,before.lodging);
  assert.deepEqual(assertCaseJourney(row,after),fixed);
  assert.equal((await recovered(status)).status,'saved');
  assert.equal(host.generationCalls(),1);
  assert.deepEqual(artifactPair(host),pair);
  if(row.number==='07'){
   connection=await host.restart({expired:true});
   recovered=client(connection.base,connection.owner);
   assert.equal((await recovered('/health')).calibrationReadOnly,true);
   assert.equal((await recovered(status)).status,'saved');
   await recovered(jobs,host.input,403);
   assert.equal(host.generationCalls(),1);
  }
 });
}

test('case selection and receipts are isolated; historical CAL-03 and Sol flags cannot authorize a new run',t=>{
 const hosts=calibrationRunIds.map(run=>createCalibrationCaseTest(run));
 t.after(()=>Promise.all(hosts.map(host=>host.close())));
 const fingerprints=new Set(),requests=new Set(),directories=new Set(),databases=new Set();
 for(const host of hosts){
  const {env}=host,pre=wholePilotPreflight(env),storage=calibrationStorage(env.RIHLA_WHOLE_PILOT_RUN);
  fingerprints.add(pre.requestFingerprint);requests.add(host.input.requestId);directories.add(host.directory);databases.add(env.RIHLA_USAGE_DB);
  assert.ok(calibrationApproval(env,pre,env[REHEARSAL]));
  for(const patch of [{RIHLA_CALIBRATION_WEB:undefined},{RIHLA_CAL03_WEB:CALIBRATION_RUN},{RIHLA_WHOLE_SOL_LIVE_WEB:'1'}]){
   assert.throws(()=>selectWholePilot({...env,...patch}),{code:'PILOT_RUN_NOT_APPROVED'});
  }
  const saved=readFileSync(host.receiptPath,'utf8'),other=hosts.find(h=>h!==host);
  writeFileSync(host.receiptPath,JSON.stringify({...JSON.parse(saved),timeoutMs:420000}));
  assert.equal(calibrationApproval(env,pre,env[REHEARSAL]),null);
  writeFileSync(host.receiptPath,readFileSync(other.receiptPath,'utf8'));
  assert.equal(calibrationApproval(env,pre,env[REHEARSAL]),null);
  writeFileSync(host.receiptPath,saved);
  const foreign=join(host.directory,other.env.RIHLA_WHOLE_PILOT_RUN+'.claim.json');
  writeFileSync(foreign,'{}',{mode:0o600});
  assert.equal(calibrationApproval(env,pre,env[REHEARSAL]),null);
  rmSync(foreign);
  assert.equal(calibrationApproval({...env,RIHLA_USAGE_DB:other.env.RIHLA_USAGE_DB},pre,env[REHEARSAL]),null);
  assert.ok(readdirSync(host.directory).includes(storage.usageName));
  assert.equal(calibrationApproval(env,pre,globalThis.fetch),null);
 }
 for(const set of [fingerprints,requests,directories,databases])assert.equal(set.size,5);
});

test('meter and usage status keep new calibration pending and exclusively held for 960 seconds',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-cal-meter-'));
 const ledger=openUsageLedger(join(directory,'usage.sqlite'));
 t.after(()=>{ledger.close();rmSync(directory,{recursive:true,force:true})});
 const runId=calibrationRunIds[3],env={RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_OPENAI_DAILY_LIMIT:'2'};
 const start=Date.parse('2026-12-23T10:00:00Z'),descriptor='synthetic metering only';
 let now=start;
 const {promise,resolve}=Promise.withResolvers();
 const pending=meterProviderCall('openai','discovery',{env,ledger,fetcher:()=>assert.fail('unexpected transport'),descriptor,clock:()=>now},()=>promise);
 const usage=(at)=>ledger.status(env,start+at).providers.find(row=>row.provider==='openai').reportedUsage[0];
 try{
  for(const at of [300001,480001,900000,959999]){
   assert.throws(()=>ledger.reserve('openai','discovery',2,start+at,descriptor),{code:'PROVIDER_DUPLICATE_IN_FLIGHT'});
   assert.equal(usage(at).pending,1);
   assert.equal(usage(at).unresolved,0);
  }
  assert.equal(usage(960000).pending,0);
  assert.equal(usage(960000).unresolved,1);
 }finally{
  now=start+900000;
  resolve({status:'completed',output:[]});
  await pending;
 }
 assert.equal(usage(900000).responses,1);
});

test('new calibration cannot enter through the non-web runner or repeat after an unknown outcome',async t=>{
 const runId=calibrationRunIds[2],host=createCalibrationCaseTest(runId,{outcome:'timeout'});
 t.after(()=>host.close());
 await assert.rejects(runApprovedWholePilot(runId,{env:host.env,fetcher:host.env[REHEARSAL]}),{code:'PILOT_RUN_NOT_APPROVED'});
 const base=await host.listen(),call=client(base,host.accounts[0]);
 const jobs='/itineraries/jobs',status=jobs+'/'+host.input.requestId;
 await call(jobs,host.input,202);
 const job=await settled(call,status),pair=artifactPair(host);
 assert.equal(job.status,'unknown_outcome');
 const connection=await host.restart(),recovered=client(connection.base,connection.owner);
 assert.deepEqual(await recovered(status),job);
 assert.deepEqual(await recovered(jobs,host.input),job);
 assert.equal(host.generationCalls(),1);
 assert.deepEqual(artifactPair(host),pair);
});

test('eight-day Tokyo review remains readable but cannot save a genuine conflict',async t=>{
 const host=createCalibrationCaseTest(calibrationRunIds[3],{outcome:'conflict'});
 t.after(()=>host.close());
 const base=await host.listen(),call=client(base,host.accounts[0]);
 const jobs='/itineraries/jobs',status=jobs+'/'+host.input.requestId;
 await call(jobs,host.input,202);
 const job=await settled(call,status);
 assert.equal(job.status,'unavailable');
 assert.equal(job.review.days.length,8);
 assert.equal(Object.hasOwn(job.review,'travelTimeConflicts'),false);
 assert.equal(job.draftTripId,undefined);
 assert.equal((await call('/me/trips')).trips.length,0);
 assert.equal(host.generationCalls(),1);
});

test('known travel window mismatch is a review, not a rewritten time or a fabricated missing field',async t=>{
 const host=createCalibrationCaseTest(calibrationRunIds[1]);
 t.after(()=>host.close());
 const {plan}=wholePilotPreflight(host.env),claims=calibrationTestClaims(host.env.RIHLA_WHOLE_PILOT_RUN);
 claims.journey.travelSegments[0].arriveAt='2027-02-15T11:00:00+02:00';
 claims.journey.travelSegments[0].durationMinutes-=60;
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(claims)}]}]};
 const report=wholeReferencePilotReport({identity:plan.identity,raw},{env:host.env});
 assert.equal(report.result,'review_needed');
 assert.ok(report.projected.issues.some(item=>item.code==='CALIBRATION_TRAVEL_WINDOW_CONFLICT'));
 assert.equal(report.claims.journey.travelSegments[0].arriveAt,'2027-02-15T11:00:00+02:00');
 assert.equal(host.generationCalls(),0);
});

test('owner preparation uses distinct fixed directories and exclusive receipts; no network or real key',t=>{
 const home=realpathSync(mkdtempSync(join(tmpdir(),'rihla-calibration-owner-test-')));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const script=fileURLToPath(new URL('../scripts/research-calibration-preflight.mjs',import.meta.url));
 for(const runId of calibrationRunIds){
  const storage=calibrationStorage(runId),directory=join(home,storage.directoryName);
  const env={HOME:home,RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
   OPENAI_API_KEY:'offline-receipt-test-not-a-real-key',RIHLA_REFERENCE_PILOT:'1',RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1',
   RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:directory,RIHLA_USAGE_DB:join(directory,storage.usageName)};
  const prepare=()=>spawnSync(process.execPath,[script,'--prepare',runId],{env,encoding:'utf8'});
  const result=prepare();
  assert.equal(result.status,0,result.stderr);
  const view=JSON.parse(result.stdout),path=join(directory,runId+'.approval.json'),original=readFileSync(path,'utf8');
  assert.equal(view.requestFingerprint,planCalibration(runId).requestFingerprint);
  assert.equal(view.networkExecuted,false);
  assert.equal(JSON.parse(original).scope,storage.liveScope);
  assert.equal(original.includes(env.OPENAI_API_KEY),false);
  assert.equal(prepare().status,1);
  assert.equal(readFileSync(path,'utf8'),original);
 }
 assert.equal(readdirSync(home).length,5);
});

const timeConflicts=[
 [1,[{kind:'arrival',at:'2027-02-15T10:05:00.000Z'}]],
 [2,[{kind:'arrival',at:'2027-02-02T10:55:00.000Z'},{kind:'departure',at:'2027-02-06T17:05:00.000Z'}]],
 [3,[{kind:'departure',at:'2027-03-24T14:20:00.000Z'}]]
];
for(const [index,expected] of timeConflicts){
 test(calibrationRunIds[index]+' travel conflict exposes only direction and time after strict replay',async t=>{
  const host=createCalibrationCaseTest(calibrationRunIds[index],{outcome:'travel-time'});
  t.after(()=>host.close());
  const call=client(await host.listen(),host.accounts[0]);
  const jobs='/itineraries/jobs',path=jobs+'/'+host.input.requestId;
  await call(jobs,host.input,202);
  const job=await settled(call,path);
  assert.equal(job.status,'unavailable');
  assert.deepEqual(job.review.travelTimeConflicts,expected);
  assert.equal(job.draftTripId,undefined);
  assert.deepEqual((await call('/me/trips')).trips,[]);
  const pair=artifactPair(host);
  const {base,owner}=await host.restart({expired:true});
  const recovered=client(base,owner);
  assert.deepEqual(await recovered(path),job);
  assert.deepEqual(artifactPair(host),pair);
  assert.equal(host.generationCalls(),1);
 });
}
