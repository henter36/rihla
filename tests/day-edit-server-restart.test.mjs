import test from 'node:test';
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import fx from '../mobile/ui/unified-fixture-client.cjs';

async function receive(child,type){
 const [message]=await Promise.race([
  once(child,'message'),
  once(child,'exit').then(()=>{throw new Error('Lab exited before '+type)})
 ]);
 assert.equal(message.type,type);
 return message;
}
async function terminate(child){
 if(child.exitCode!==null||child.signalCode!==null)return;
 const done=once(child,'exit');
 child.kill('SIGKILL');
 await done;
}
async function launch(t,options={}){
 const child=fork(new URL('./day-edit-restart-worker.mjs',import.meta.url),[],{serialization:'advanced',execArgv:[]});
 t.after(()=>terminate(child));
 const ready=receive(child,'ready');
 child.send(options);
 const config=await ready;
 const source=createApiSource(config);
 const api=fx.fixtureApi(source);
 return {
  ...config,api,
  resume:()=>source.get('/lab/resume'),
  preview:input=>source.post(fx.BASE+'/day-edits/preview',input),
  decide:input=>source.post(fx.BASE+'/day-edits/decision',input),
  reserved:()=>receive(child,'reserved'),
  committed:()=>receive(child,'committed'),
  acknowledge:success=>child.send({type:success?'retained':'failed'}),
  kill:()=>terminate(child),
  async checkpoint(counts){
   const pending=receive(child,'snapshot');
   child.send({type:'checkpoint'});
   const result=await pending;
   assert.deepEqual(result.counts,counts);
   await terminate(child);
   return result.snapshot;
  }
 };
}
function editRequest(trip){
 const day=trip.plan.suggestedProgram.days[1];
 return {requestId:randomUUID(),tripId:trip.id,dayId:day.id,baseRevision:trip.revision,
  change:{kind:'replace',visitId:day.visits[0].id,reason:'rain'}};
}
function approve({requestId,tripId,dayId,baseRevision,previewId}){
 return {requestId,tripId,dayId,baseRevision,previewId,decisionId:randomUUID(),decision:'approve'};
}
async function save(lab,draft){
 return lab.api.save(fx.attemptView(draft,draft.requestId).save);
}
test('control: killing the server without a checkpoint loses the in-memory draft',async t=>{
 const first=await launch(t);
 const draft=await first.api.start(first.request);
 assert.equal(draft.status,'draft_ready');
 await first.kill();
 const next=await launch(t);
 assert.deepEqual(await next.resume(),{drafts:[],edits:[]});
 assert.deepEqual(await next.api.list(),{trips:[]});
});
test('restore across three server restarts without another generation, edit or approval',async t=>{
 const first=await launch(t);
 const draft=await first.api.start(first.request);
 const second=await launch(t,{snapshot:await first.checkpoint([1,0])});
 const stale=createApiSource({base:second.base,token:first.token});
 await assert.rejects(stale.get('/lab/resume'),{status:401});
 const state=await second.resume();
 assert.deepEqual(state,{drafts:[draft],edits:[]});
 const trip=await save(second,state.drafts[0]);
 const preview=await second.preview(editRequest(trip));
 const third=await launch(t,{snapshot:await second.checkpoint([0,1])});
 const resumed=await third.resume();
 assert.deepEqual(resumed,{drafts:[],edits:[preview]});
 assert.deepEqual(await third.api.read(trip.id),trip);
 const decision=approve(resumed.edits[0]);
 const receipt=await third.decide(decision);
 const fourth=await launch(t,{snapshot:await third.checkpoint([0,0])});
 assert.deepEqual(await fourth.resume(),{drafts:[],edits:[]});
 const {trips}=await fourth.api.list();
 assert.equal(trips.length,1);
 assert.equal(trips[0].revision,2);
 const saved=await fourth.api.read(trips[0].id);
 assert.equal(saved.id,trip.id);
 assert.deepEqual(saved.plan.suggestedProgram.days[1],preview.days[0]);
 assert.deepEqual(await fourth.decide(decision),receipt);
 assert.deepEqual(await fourth.api.read(trip.id),saved);
 await fourth.checkpoint([0,0]);
});
test('interrupt after dispatch: preserve unknown outcome and do not invoke another model',async t=>{
 const first=await launch(t,{pause:true});
 const trip=await save(first,await first.api.start(first.request));
 const input=editRequest(trip);
 const waiting=first.reserved();
 const interrupted=assert.rejects(first.preview(input),{offline:true});
 await waiting;
 const snapshot=await first.checkpoint([1,1]);
 await interrupted;
 const next=await launch(t,{snapshot});
 const state=await next.resume();
 assert.equal(state.edits.length,1);
 assert.equal(state.edits[0].status,'unknown_outcome');
 assert.deepEqual(await next.preview(input),state.edits[0]);
 await assert.rejects(next.decide(approve({...input,previewId:randomUUID()})),{status:409});
 assert.deepEqual(await next.api.read(trip.id),trip);
 await next.checkpoint([0,0]);
});
test('restarting does not renew an expired preview',async t=>{
 const first=await launch(t);
 const trip=await save(first,await first.api.start(first.request));
 const preview=await first.preview(editRequest(trip));
 const next=await launch(t,{snapshot:await first.checkpoint([1,1]),elapsed:60000});
 assert.deepEqual(await next.resume(),{drafts:[],edits:[]});
 await assert.rejects(next.decide(approve(preview)),{status:409});
 assert.deepEqual(await next.api.read(trip.id),trip);
 await next.checkpoint([0,0]);
});
test('retain trip and receipt together before HTTP success, including a lost response',async t=>{
 for(const acknowledge of [false,true]){
  const first=await launch(t);
  const trip=await save(first,await first.api.start(first.request));
  const preview=await first.preview(editRequest(trip));
  const decision=approve(preview);
  const second=await launch(t,{snapshot:await first.checkpoint([1,1]),confirmCopy:true});
  const committed=second.committed();
  const response=second.decide(decision);
  const outcome=acknowledge?response:assert.rejects(response,{offline:true});
  const copy=await committed;
  if(acknowledge){
   second.acknowledge(true);
   assert.equal((await outcome).revision,2);
  }
  await second.kill();
  if(!acknowledge)await outcome;
  const third=await launch(t,{snapshot:copy.snapshot});
  assert.deepEqual(await third.resume(),{drafts:[],edits:[]});
  const saved=await third.api.read(trip.id);
  assert.equal(saved.revision,2);
  assert.deepEqual(saved.plan.suggestedProgram.days[1],preview.days[0]);
  assert.equal((await third.decide(decision)).revision,2);
  assert.deepEqual(await third.api.read(trip.id),saved);
  await third.checkpoint([0,0]);
 }
});
test('no false success when the independent copy is unavailable, retry the same decision',async t=>{
 const lab=await launch(t,{confirmCopy:true});
 const trip=await save(lab,await lab.api.start(lab.request));
 const decision=approve(await lab.preview(editRequest(trip)));
 const first=lab.committed();
 const failure=assert.rejects(lab.decide(decision),{status:503,code:'FIXTURE_UNAVAILABLE'});
 await first;
 lab.acknowledge(false);
 await failure;
 const next=lab.committed();
 const retry=lab.decide(decision);
 const copy=await next;
 lab.acknowledge(true);
 assert.equal((await retry).revision,2);
 await lab.kill();
 const restored=await launch(t,{snapshot:copy.snapshot});
 assert.equal((await restored.api.read(trip.id)).revision,2);
 await restored.checkpoint([0,0]);
});
