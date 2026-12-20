import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {chmodSync,existsSync,linkSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {wholeReferencePilotCase} from '../server/reference-whole-pilot-report.mjs';
import {ORIGINAL_RUN,SECOND_RUN} from '../server/reference-whole-pilot-selection.mjs';
import {wholeOperatorTripPath} from '../server/reference-whole-operator-store.mjs';

const childScript=fileURLToPath(new URL('./helpers/whole-operator-restart-child.mjs',import.meta.url));
const input=wholeReferencePilotCase().input,id=input.requestId,jobs='/itineraries/jobs',job=jobs+'/'+id,draft='/itineraries/'+id;
const at=Date.parse('2026-12-18T12:00:00Z');
const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
function directory(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-operator-restart-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
async function launch(t,dir,clock,noProvider=false,holdResponse=false){
 const child=fork(childScript,[],{env:{...process.env,TEST_PILOT_DIR:dir,TEST_USAGE_DB:join(dir,'usage.sqlite'),
  TEST_CLOCK:String(clock),TEST_NO_PROVIDER:noProvider?'1':'0',TEST_HOLD_RESPONSE:holdResponse?'1':'0'},stdio:['ignore','ignore','inherit','ipc']});
 const exited=once(child,'exit');
 t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited}});
 const {base,owner}=await Promise.race([once(child,'message').then(([data])=>data),exited.then(()=>{throw new Error('host exited before listening')})]);
 const request=async(path,body,token=owner.token)=>{
  const r=await fetch(base+path,{headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
 };
 return {owner,request,close:async()=>{child.send('close');assert.deepEqual(await exited,[0,null])},
  crash:async()=>{child.kill('SIGKILL');assert.deepEqual(await exited,[null,'SIGKILL'])}};
}
async function waitForDraft(host){
 for(let i=0;i<150;i++){
  const r=await host.request(job);
  if(r.body.status==='draft_ready')return r.body;
  assert.equal(r.body.status,'running',JSON.stringify(r));
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.fail('draft not ready');
}
function artifacts(dir){
 return [ORIGINAL_RUN+'.claim.json',ORIGINAL_RUN+'.json'].map(name=>readFileSync(join(dir,name),'utf8'));
}
function verifyStore(dir,expected){
 const path=join(dir,ORIGINAL_RUN+'.trips-test','owned.sqlite'),db=new DatabaseSync(path,{readOnly:true});
 try{
  const counts=['owned_attempts','owned_generation_drafts','owned_trips'].map(table=>db.prepare('SELECT count(*) AS n FROM '+table).get().n);
  assert.deepEqual(counts,expected);
  assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='account_sessions'").get().n,0);
 }finally{db.close()}
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 try{assert.equal(ledger.status({RIHLA_OPENAI_DAILY_LIMIT:'2'}).providers.find(row=>row.provider==='openai').attempts,1)}
 finally{ledger.close()}
}
async function previewAfterCrash(host,root,expected){
 // No generation POST to repopulate the owner's in-memory request context.
 const command={baseRevision:3,activityId:'d2-v1',proposedStart:630};
 const preview=await host.request(root+'/reference-visit-edit/preview',command);
 assert.equal(preview.status,200,JSON.stringify(preview));
 assert.equal(preview.body.impact.previousStart,660);
 assert.deepEqual((await host.request(root+'/model')).body,expected);
 return {...command,previewFingerprint:preview.body.previewFingerprint};
}
async function saveAfterRestart(host,root,change,expected){
 const approve=root+'/reference-visit-edit/approve';
 const saved=await host.request(approve,change);
 assert.equal(saved.status,200,JSON.stringify(saved));
 assert.deepEqual(saved.body.trip,{id:expected.id,revision:4});
 assert.equal(saved.body.bookingExecuted,false);
 assert.equal((await host.request(approve,change)).status,409);
 // Moving earlier still fits both existing legs. No other field may change.
 const finalTrip=structuredClone(expected);
 finalTrip.revision=4;
 finalTrip.journey.referencePlan.days[1].visits[0].start=630;
 assert.deepEqual((await host.request(root+'/model')).body,finalTrip);
 assert.deepEqual((await host.request('/me/trips')).body.trips.map(x=>x.revision),[4]);
}
test('durable public pilot: recover a saved trip, preview another edit and approve across restarts',async t=>{
 const dir=directory(t),first=await launch(t,dir,at);
 assert.equal((await first.request('/health')).body.database,'persistent_sqlite');
 assert.equal((await first.request(jobs,input)).status,202);
 const prepared=await waitForDraft(first),preview=(await first.request(draft)).body,original=artifacts(dir);
 await first.close();
 const second=await launch(t,dir,at+60000,true);
 assert.notEqual(second.owner.token,first.owner.token);
 assert.equal((await second.request(job,undefined,first.owner.token)).status,401);
 assert.deepEqual((await second.request(job)).body,prepared);
 assert.deepEqual((await second.request(draft)).body,preview);
 const saved=await second.request(draft+'/approve',approval);
 assert.equal(saved.status,201);
 const tripId=saved.body.trip.id,root='/trips/'+tripId;
 assert.equal(tripId,prepared.draftTripId);
 const before=(await second.request(root+'/model')).body;
 const command={baseRevision:2,activityId:'d2-v1',proposedStart:660};
 const edit=await second.request(root+'/reference-visit-edit/preview',command);
 assert.equal(edit.status,200,JSON.stringify(edit));
 assert.deepEqual((await second.request(root+'/model')).body,before);
 const applied=await second.request(root+'/reference-visit-edit/approve',{...command,previewFingerprint:edit.body.previewFingerprint});
 assert.equal(applied.status,200,JSON.stringify(applied));
 const expected=(await second.request(root+'/model')).body;
 assert.equal(expected.revision,3);
 assert.equal(expected.journey.referencePlan.days[1].visits[0].start,660);
 assert.deepEqual(expected.journey.travelSegments,before.journey.travelSegments);
 assert.deepEqual(expected.journey.lodging,before.journey.lodging);
 // Crash after the successful HTTP response; SQLite has already committed.
 await second.crash();
 const third=await launch(t,dir,at+3600000,true);
 assert.equal((await third.request(root+'/model',undefined,second.owner.token)).status,401);
 assert.deepEqual((await third.request(job)).body,{requestId:id,status:'saved',savedTripId:tripId});
 assert.deepEqual((await third.request('/me/trips')).body.trips.map(x=>({id:x.id,revision:x.revision})),[{id:tripId,revision:3}]);
 assert.deepEqual((await third.request(root+'/model')).body,expected);
 const nextEdit=await previewAfterCrash(third,root,expected);
 // Duplicate start cannot dispatch even if the user tries it manually.
 assert.deepEqual((await third.request(jobs,input)).body,{requestId:id,status:'saved',savedTripId:tripId});
 assert.equal((await third.request(jobs,{...input,origin:'different'})).status,400);
 assert.equal((await third.request(root+'/reference-visit-edit/approve',{...command,previewFingerprint:edit.body.previewFingerprint})).status,409);
 await third.close();
 const fourth=await launch(t,dir,at+3660000,true);
 assert.equal((await fourth.request(root+'/reference-visit-edit/approve',nextEdit,third.owner.token)).status,401);
 await saveAfterRestart(fourth,root,nextEdit,expected);
 await fourth.close();
 assert.deepEqual(artifacts(dir),original);verifyStore(dir,[1,0,1]);
});
test('durable expired draft is never recreated with another identity or extended after process restart',async t=>{
 const dir=directory(t),first=await launch(t,dir,at);
 assert.equal((await first.request(jobs,input)).status,202);
 const prepared=await waitForDraft(first),original=artifacts(dir);
 await first.close();
 const second=await launch(t,dir,Date.parse(prepared.expiresAt)+1,true);
 const unavailable={requestId:id,status:'unavailable'};
 assert.deepEqual((await second.request(job)).body,unavailable);
 assert.deepEqual((await second.request(jobs,input)).body,unavailable);
 assert.equal((await second.request(draft)).status,404);
 assert.deepEqual((await second.request('/me/trips')).body,{trips:[]});
 await second.close();
 assert.deepEqual(artifacts(dir),original);verifyStore(dir,[1,0,0]);
});
test('crash after the durable provider claim does not repeat the request or invent a draft',async t=>{
 const dir=directory(t),first=await launch(t,dir,at,false,true);
 assert.equal((await first.request(jobs,input)).status,202);
 const claimPath=join(dir,ORIGINAL_RUN+'.claim.json'),reportPath=join(dir,ORIGINAL_RUN+'.json');
 const marker=join(dir,'synthetic-dispatch-entered');
 for(let i=0;i<150&&!existsSync(marker);i++)await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(readFileSync(marker,'utf8'),'1');
 const claim=readFileSync(claimPath,'utf8');
 assert.equal(existsSync(reportPath),false);
 await first.crash();
 const second=await launch(t,dir,at+60000,true);
 const expected={requestId:id,status:'unknown_outcome'};
 assert.deepEqual((await second.request(job)).body,expected);
 assert.deepEqual((await second.request(jobs,input)).body,expected);
 assert.equal((await second.request(draft)).status,404);
 assert.deepEqual((await second.request('/me/trips')).body,{trips:[]});
 await second.close();
 assert.equal(readFileSync(claimPath,'utf8'),claim);
 assert.equal(existsSync(reportPath),false);
 verifyStore(dir,[1,0,0]);
});
test('durable path is opt-in, private, fixed by run and separated from live transport',t=>{
 const dir=directory(t),base={RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_PLAN_MODEL:'sample-model'};
 assert.equal(wholeOperatorTripPath(base,{testTransport:true}),null);
 const config={...base,RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1'};
 const tested=wholeOperatorTripPath(config,{testTransport:true}),live=wholeOperatorTripPath(config,{testTransport:false});
 assert.notEqual(tested,live);
 assert.notEqual(tested,wholeOperatorTripPath({...config,RIHLA_WHOLE_PILOT_RUN:SECOND_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol'},{testTransport:true}));
 const outside=join(dir,'outside');writeFileSync(outside,'not SQLite',{mode:0o600});
 rmSync(tested);
 for(const link of [symlinkSync,linkSync]){
  link(outside,tested);
  assert.throws(()=>wholeOperatorTripPath(config,{testTransport:true}),{code:'REFERENCE_WHOLE_OPERATOR_STORE_INVALID'});
  rmSync(tested);
 }
 const testDir=join(dir,ORIGINAL_RUN+'.trips-test');
 chmodSync(testDir,0o755);
 assert.throws(()=>wholeOperatorTripPath(config,{testTransport:true}),{code:'REFERENCE_WHOLE_OPERATOR_STORE_INVALID'});
 chmodSync(testDir,0o700);
 symlinkSync(outside,tested+'-journal');
 assert.throws(()=>wholeOperatorTripPath(config,{testTransport:true}),{code:'REFERENCE_WHOLE_OPERATOR_STORE_INVALID'});
 rmSync(testDir,{recursive:true});mkdirSync(outside+'-dir',{mode:0o700});symlinkSync(outside+'-dir',testDir);
 assert.throws(()=>wholeOperatorTripPath(config,{testTransport:true}),{code:'REFERENCE_WHOLE_OPERATOR_STORE_INVALID'});
});
