import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,mkdtempSync,readFileSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createUnifiedFixtureDatabase} from '../server/unified-device-fixture.mjs';
import {assertUnifiedFixtureDatabase,openBackgroundProofDatabase} from '../server/unified-fixture-database.mjs';
import {flexibleBackgroundProofAttemptAccess} from '../server/flexible-plan-attempt-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {flexiblePilotBackgroundFixture} from '../server/flexible-pilot-background-fixture.mjs';

const sample=JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8'));
const request=sample.request,draftId='00000000-0000-4000-8000-000000000012';
const providerId='resp_synthetic_background_1';
function completed(){
 return {id:providerId,status:'completed',model:'synthetic-background-pilot',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(sample.model)}]}],
  usage:{input_tokens:1000,output_tokens:500,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:250}}};
}
function harness(t,handler){
 const directory=mkdtempSync(join(tmpdir(),'rihla-background-proof-')),path=join(directory,'proof.sqlite');
 let db=new DatabaseSync(path),authorized=true,elapsed=0;
 const calls=[];
 const transport=async input=>{calls.push(structuredClone(input));return handler(input,elapsed)};
 const readAuthorizedContext=id=>authorized&&id===request.requestId?{request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const access=(ownerId='synthetic_owner')=>flexiblePilotBackgroundFixture(db,{ownerId,transport,readAuthorizedContext,testOnly:true});
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})});
 return {access,calls,advance:ms=>{elapsed+=ms},reopen(){db.close();db=new DatabaseSync(path);return access()},
  revoke:()=>{authorized=false},restore:()=>{authorized=true},corrupt:sql=>db.exec(sql),
  raw:()=>db.prepare('SELECT body FROM background_public_pilot_proof').get()?.body};
}
function delayed(input,elapsed){
 if(input.method==='POST')return {id:providerId,status:'queued'};
 if(elapsed<301000)return {id:providerId,status:'in_progress'};
 return completed();
}
test('background proof keeps open search, binds a distinct request and recovers after more than four minutes',async t=>{
 const f=harness(t,delayed),a=f.access();
 assert.notEqual(a.requestFingerprint,a.foregroundFingerprint);
 assert.deepEqual(await a.start(request,draftId),{requestId:request.requestId,status:'queued',outcome:null});
 const post=f.calls[0];
 assert.equal(post.method,'POST');
 assert.equal(post.body.background,true);
 assert.equal(post.body.store,false);
 assert.equal(post.body.reasoning.effort,'high');
 assert.equal(post.body.tools[0].type,'web_search');
 assert.equal(post.body.max_tool_calls,56);
 assert.ok(f.raw().includes(providerId));
 assert.ok(!f.raw().includes('instructions'));
 const reopened=f.reopen();
 assert.equal(reopened.recover(request,draftId).status,'queued');
 assert.equal((await reopened.start(request,draftId)).status,'queued');
 f.advance(240001);
 assert.equal((await reopened.poll(request,draftId)).status,'in_progress');
 f.advance(61000);
 const result=await reopened.poll(request,draftId);
 assert.equal(result.status,'completed');
 assert.equal(result.outcome.kind,'flexible');
 assert.equal(result.outcome.requestId,request.requestId);
 assert.equal(result.outcome.draftId,draftId);
 assert.equal(result.outcome.bookingExecuted,false);
 assert.equal(result.outcome.readiness,'conditional');
 assert.deepEqual(f.reopen().recover(request,draftId),result);
 assert.deepEqual(await f.access().poll(request,draftId),result);
 assert.deepEqual(f.calls.map(({method,path})=>[method,path]),[
  ['POST','/v1/responses'],['GET','/v1/responses/'+providerId],['GET','/v1/responses/'+providerId]]);
 assert.ok(!f.raw().includes('input_tokens'));
});
test('concurrent first requests use an exclusive claim; missing creation acknowledgement remains unknown after reopen',async t=>{
 let release,entered;
 const waiting=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{entered=resolve});
 const f=harness(t,async()=>{entered();await waiting;throw new Error('lost creation acknowledgement')});
 const first=f.access().start(request,draftId);
 await started;
 assert.equal((await f.access().start(request,draftId)).status,'unknown_outcome');
 release();
 assert.equal((await first).status,'unknown_outcome');
 const reopened=f.reopen();
 assert.equal((await reopened.start(request,draftId)).status,'unknown_outcome');
 assert.equal((await reopened.poll(request,draftId)).status,'unknown_outcome');
 assert.equal(f.calls.length,1);
});
test('recovery polls only the saved provider identifier; a lost retrieval response never starts a new generation',async t=>{
 let lost=true;
 const f=harness(t,input=>{
  if(input.method==='POST')return {id:providerId,status:'queued'};
  if(lost){lost=false;throw new Error('connection interrupted')}
  return completed();
 });
 await f.access().start(request,draftId);
 const reopened=f.reopen();
 assert.equal((await reopened.poll(request,draftId)).status,'unknown_outcome');
 assert.equal(reopened.recover(request,draftId).status,'queued');
 assert.equal((await reopened.poll(request,draftId)).status,'completed');
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET','GET']);
});
test('a response for a different provider identity cannot overwrite the saved receipt',async t=>{
 const f=harness(t,input=>input.method==='POST'?{id:providerId,status:'queued'}:{...completed(),id:'resp_other'});
 const a=f.access();
 await a.start(request,draftId);
 await assert.rejects(a.poll(request,draftId),{code:'BACKGROUND_PROOF_RESPONSE_INVALID'});
 assert.equal(a.recover(request,draftId).status,'queued');
 assert.equal(f.calls.length,2);
});
test('owner, draft, authorized context and journal corruption are checked before polling',async t=>{
 const f=harness(t,delayed),a=f.access();
 await a.start(request,draftId);
 await assert.rejects(f.access('other_owner').start(request,draftId),{code:'BACKGROUND_PROOF_CASE_CONFLICT'});
 assert.throws(()=>a.recover(request,'00000000-0000-4000-8000-000000000099'),{code:'BACKGROUND_PROOF_CASE_CONFLICT'});
 f.revoke();
 await assert.rejects(a.poll(request,draftId),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 f.restore();
 f.corrupt("UPDATE background_public_pilot_proof SET body=body||' '");
 await assert.rejects(a.poll(request,draftId),{code:'BACKGROUND_PROOF_JOURNAL_INVALID'});
 assert.equal(f.calls.length,1);
});
test('incomplete, cancelled and failed terminal responses never become a draft or trigger another POST',async t=>{
 for(const status of ['incomplete','cancelled','failed']){
  const f=harness(t,input=>input.method==='POST'?{id:providerId,status:'queued'}:{id:providerId,status});
  const a=f.access();
  await a.start(request,draftId);
  assert.deepEqual(await a.poll(request,draftId),{requestId:request.requestId,status,outcome:null});
  assert.equal((await a.poll(request,draftId)).status,status);
  assert.equal((await a.start(request,draftId)).status,status);
  assert.equal(f.calls.length,2);
 }
});
test('a malformed or wrong-model completed response cannot become a usable draft',async t=>{
 const f=harness(t,input=>input.method==='POST'?{id:providerId,status:'queued'}:{...completed(),model:'different-model'});
 await f.access().start(request,draftId);
 const result=await f.access().poll(request,draftId);
 assert.deepEqual(result,{requestId:request.requestId,status:'unavailable',outcome:null});
 assert.equal((await f.access().start(request,draftId)).status,'unavailable');
});
test('native fetch and accidental non-test activation are rejected',t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 const options={ownerId:'owner',transport:globalThis.fetch,readAuthorizedContext:()=>null,testOnly:true};
 assert.throws(()=>flexiblePilotBackgroundFixture(db,options),{code:'BACKGROUND_PROOF_FIXTURE_REQUIRED'});
 assert.throws(()=>flexiblePilotBackgroundFixture(db,{...options,transport:()=>null,testOnly:false}),{code:'BACKGROUND_PROOF_FIXTURE_REQUIRED'});
});

test('the existing attempt and save path publishes the recovered background result exactly once',async t=>{
 const f=harness(t,delayed),db=createUnifiedFixtureDatabase();
 t.after(()=>db.close());
 const readAuthorizedContext=id=>id===request.requestId?{request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 let at=Date.parse('2026-12-17T04:00:00Z');
 const access=background=>flexibleBackgroundProofAttemptAccess(db,{ownerId:'synthetic_owner',
  clock:()=>at,readAuthorizedContext,background,testOnly:true});
 const first=access(f.access());
 const waiting=await first.start(request);
 assert.equal(waiting.status,'unknown_outcome'); // current contract has no running envelope
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 const reopened=f.reopen(),second=access(reopened);
 f.advance(301000);at+=301000;
 assert.equal((await second.start(request)).status,'unknown_outcome');
 const providerResult=await reopened.pollExisting(request);
 assert.equal(providerResult.status,'completed');
 const ready=second.recover(request);
 assert.equal(ready.status,'draft_ready');
 assert.deepEqual(ready.outcome,providerResult.outcome);
 assert.deepEqual(second.recover(request),ready);
 const save={requestId:request.requestId,draftId:ready.outcome.draftId,resultRevision:ready.outcome.revision,tripId:null,baseRevision:null};
 const trip=second.saveFirst(save);
 assertSchema('UnifiedTripSavedProposed',trip);
 assert.equal(trip.id,ready.tripId);
 assert.deepEqual(second.saveFirst(save),trip);
 assert.deepEqual(second.recover(request),{status:'saved',tripId:trip.id});
 const row=db.prepare('SELECT body FROM owned_trips WHERE id=?').get(trip.id);
 assert.deepEqual(JSON.parse(row.body).trip,trip);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET']);
});

test('a late pending poll cannot regress an already completed candidate',async t=>{
 let release,entered,reads=0;
 const waiting=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{entered=resolve});
 const f=harness(t,async input=>{
  if(input.method==='POST')return {id:providerId,status:'queued'};
  reads++;
  if(reads===1){entered();await waiting;return {id:providerId,status:'in_progress'}}
  return completed();
 });
 const a=f.access();
 await a.start(request,draftId);
 const slow=a.poll(request,draftId);
 await started;
 const final=await a.poll(request,draftId);
 release();
 assert.deepEqual(await slow,final);
 assert.equal(a.recover(request,draftId).status,'completed');
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET','GET']);
});
test('revocation while the initial reply is in flight preserves the provider ID but withholds the result',async t=>{
 let release,entered;
 const waiting=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{entered=resolve});
 const f=harness(t,async input=>{
  if(input.method==='POST'){entered();await waiting}
  return completed();
 });
 const first=f.access().start(request,draftId);
 await started;
 f.revoke();release();
 await assert.rejects(first,{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 assert.ok(f.raw().includes(providerId));
 await assert.rejects(f.access().poll(request,draftId),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 f.restore();
 assert.equal((await f.reopen().poll(request,draftId)).status,'completed');
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET']);
});

test('background attempt ledger survives reopening before publication and after saving',async t=>{
 const f=harness(t,delayed),directory=mkdtempSync(join(tmpdir(),'rihla-attempt-restart-'));
 let db=openBackgroundProofDatabase(directory,{testOnly:true}),at=Date.parse('2026-12-17T04:00:00Z');
 let authorized=true;
 const readAuthorizedContext=id=>authorized&&id===request.requestId?
  {request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const access=background=>flexibleBackgroundProofAttemptAccess(db,{ownerId:'synthetic_owner',
  clock:()=>at,readAuthorizedContext,background,testOnly:true});
 const restart=()=>{db.close();db=openBackgroundProofDatabase(directory,{testOnly:true,reopen:true});return access(f.reopen())};
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})});
 let a=access(f.access());
 assert.equal((await a.start(request)).status,'unknown_outcome');
 const claim=db.prepare('SELECT id,created_at,input_fingerprint FROM owned_attempts').get();
 a=restart();
 assert.deepEqual(db.prepare('SELECT id,created_at,input_fingerprint FROM owned_attempts').get(),claim);
 assert.equal(a.recover(request).status,'unknown_outcome');
 assert.equal((await a.start(request)).status,'unknown_outcome');
 f.advance(301000);at+=301000;
 const providerResult=await f.access().pollExisting(request);
 authorized=false;
 assert.throws(()=>a.recover(request),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 authorized=true;
 const ready=a.recover(request);
 assert.equal(ready.status,'draft_ready');
 assert.deepEqual(ready.outcome,providerResult.outcome);
 const stored=JSON.parse(db.prepare('SELECT body FROM owned_generation_drafts').get().body);
 assert.equal(stored.request.authorizationRef,null);
 assert.ok(!JSON.stringify(stored).includes(request.authorizationRef));
 a=restart();
 assert.deepEqual(a.recover(request),ready);
 const save={requestId:request.requestId,draftId:ready.outcome.draftId,resultRevision:ready.outcome.revision,tripId:null,baseRevision:null};
 const trip=a.saveFirst(save);
 a=restart();
 assert.deepEqual(a.saveFirst(save),trip);
 assert.deepEqual(a.recover(request),{status:'saved',tripId:trip.id});
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET']);
});

test('lost creation acknowledgement stays unknown across both ledger restarts',async t=>{
 const f=harness(t,()=>{throw new Error('lost acknowledgement')});
 const directory=mkdtempSync(join(tmpdir(),'rihla-attempt-unknown-'));
 let db=openBackgroundProofDatabase(directory,{testOnly:true});
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})});
 const readAuthorizedContext=id=>id===request.requestId?{request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const access=background=>flexibleBackgroundProofAttemptAccess(db,{ownerId:'synthetic_owner',
  clock:()=>Date.parse('2026-12-17T04:00:00Z'),readAuthorizedContext,background,testOnly:true});
 assert.equal((await access(f.access()).start(request)).status,'unknown_outcome');
 db.close();db=openBackgroundProofDatabase(directory,{testOnly:true,reopen:true});
 const background=f.reopen(),a=access(background);
 assert.equal(a.recover(request).status,'unknown_outcome');
 assert.equal((await a.start(request)).status,'unknown_outcome');
 assert.equal((await background.pollExisting(request)).status,'unknown_outcome');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 assert.deepEqual(f.calls.map(c=>c.method),['POST']);
});

test('restart does not extend the original attempt lifetime or permit a new dispatch',async t=>{
 const f=harness(t,delayed),directory=mkdtempSync(join(tmpdir(),'rihla-attempt-expiry-'));
 let db=openBackgroundProofDatabase(directory,{testOnly:true}),at=Date.parse('2026-12-17T04:00:00Z');
 t.after(()=>{db.close();rmSync(directory,{recursive:true,force:true})});
 const readAuthorizedContext=id=>id===request.requestId?{request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}:null;
 const access=background=>flexibleBackgroundProofAttemptAccess(db,{ownerId:'synthetic_owner',
  clock:()=>at,readAuthorizedContext,background,testOnly:true});
 await access(f.access()).start(request);
 db.close();db=openBackgroundProofDatabase(directory,{testOnly:true,reopen:true});
 at+=31*60000;f.advance(31*60000);
 const background=f.reopen();
 assert.equal((await background.pollExisting(request)).status,'completed');
 assert.equal(access(background).recover(request).status,'unavailable');
 assert.equal((await access(background).start(request)).status,'unavailable');
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.deepEqual(f.calls.map(c=>c.method),['POST','GET']);
});

test('only the dedicated proof database is allowed, never arbitrary persistent files or other fixture hosts',t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-attempt-guard-'));
 const foreign=new DatabaseSync(join(directory,'foreign.sqlite'));
 const db=openBackgroundProofDatabase(directory,{testOnly:true});
 t.after(()=>{foreign.close();db.close();rmSync(directory,{recursive:true,force:true})});
 assert.throws(()=>openBackgroundProofDatabase(directory),{code:'BACKGROUND_PROOF_FIXTURE_REQUIRED'});
 assert.throws(()=>openBackgroundProofDatabase(directory,{testOnly:true}),{code:'EEXIST'});
 assert.throws(()=>assertUnifiedFixtureDatabase(foreign,{backgroundProof:true,ownerId:'synthetic_owner'}),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
 assert.throws(()=>assertUnifiedFixtureDatabase(db),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
 assert.throws(()=>assertUnifiedFixtureDatabase(db,{backgroundProof:true,ownerId:'other_owner'}),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
 assert.doesNotThrow(()=>assertUnifiedFixtureDatabase(db,{backgroundProof:true,ownerId:'synthetic_owner'}));
 const otherDirectory=mkdtempSync(join(tmpdir(),'rihla-attempt-foreign-'));
 t.after(()=>rmSync(otherDirectory,{recursive:true,force:true}));
 const foreignNamed=new DatabaseSync(join(otherDirectory,'background-attempt-proof.sqlite'));
 foreignNamed.exec('CREATE TABLE unrelated(value TEXT)');
 foreignNamed.close();
 chmodSync(join(otherDirectory,'background-attempt-proof.sqlite'),0o600);
 assert.throws(()=>openBackgroundProofDatabase(otherDirectory,{testOnly:true,reopen:true}),{code:'BACKGROUND_PROOF_DATABASE_INVALID'});
 db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>assertUnifiedFixtureDatabase(db,{backgroundProof:true,ownerId:'synthetic_owner'}),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
});

test('web driver process restart preserves pending attempt, provider id, and one saved trip',t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-background-process-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const driver=fileURLToPath(new URL('./background_web_driver.mjs',import.meta.url));
 function run(ops,reopen=false){
  const child=spawnSync(process.execPath,[driver,...(reopen?['--reopen']:[])],{
   env:{...process.env,RIHLA_BACKGROUND_PROOF_DIRECTORY:directory},input:ops.map(value=>JSON.stringify(value)).join('\n')+'\n',encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  return child.stdout.trim().split('\n').map(line=>JSON.parse(line));
 }
 const [waiting]=run([{op:'requests',body:request}]);
 assert.equal(waiting.status,'unknown_outcome');
 const [stillWaiting,elapsed,ready]=run([{op:'recover',body:request},{op:'advance'},{op:'recover',body:request}],true);
 assert.equal(stillWaiting.status,'unknown_outcome');
 assert.equal(elapsed,301000);
 assert.equal(ready.status,'draft_ready');
 const save={requestId:request.requestId,draftId:ready.outcome.draftId,resultRevision:ready.outcome.revision,tripId:null,baseRevision:null};
 const [trip,calls]=run([{op:'save',body:save},{op:'finish'}],true);
 assert.equal(trip.id,ready.tripId);
 assert.deepEqual(calls,['POST','GET','GET']);
 const [opened,replayed,finished]=run([{op:'trips/'+trip.id},{op:'save',body:save},{op:'finish'}],true);
 assert.deepEqual(opened,trip);
 assert.deepEqual(replayed,trip);
 assert.deepEqual(finished,calls);
});

test('proof launcher rejects CLI paths, nested directories and replacement provider files',t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-background-process-'));
 const nested=mkdtempSync(join(directory,'nested-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const driver=fileURLToPath(new URL('./background_web_driver.mjs',import.meta.url));
 const env={...process.env,RIHLA_BACKGROUND_PROOF_DIRECTORY:directory};
 const launch=args=>spawnSync(process.execPath,[driver,...args],{env,input:'',encoding:'utf8'});
 assert.notEqual(launch([directory]).status,0);
 assert.equal(existsSync(join(directory,'background-attempt-proof.sqlite')),false);
 assert.throws(()=>openBackgroundProofDatabase(nested,{testOnly:true}),{code:'BACKGROUND_PROOF_DIRECTORY_REQUIRED'});
 assert.equal(launch([]).status,0);
 const provider=join(directory,'synthetic-provider.sqlite');
 const foreign=join(directory,'foreign.sqlite');
 const raw=new DatabaseSync(foreign);
 raw.close();
 chmodSync(foreign,0o600);
 rmSync(provider);
 symlinkSync(foreign,provider);
 assert.notEqual(launch(['--reopen']).status,0);
 rmSync(provider);
 const replacement=new DatabaseSync(provider);
 replacement.close();
 chmodSync(provider,0o600);
 assert.notEqual(launch(['--reopen']).status,0);
});
