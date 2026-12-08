import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {createGenerationQueueDispatch} from '../server/generation-queue-dispatch.mjs';
import {startGenerationQueueSchedule} from '../server/generation-queue-schedule.mjs';
const first='11111111-1111-4111-8111-111111111111',second='22222222-2222-4222-8222-222222222222',now=Date.parse('2027-01-01T00:00:00Z');
function raw(requestId){
 return {requestId,destination:'City',startDate:'2027-01-02',endDate:'2027-01-02',planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date:'2027-01-02',title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
}
test('dispatch resumes pending queue after restart and serializes work without repeating failed providers',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-dispatch-')),path=join(dir,'db.sqlite');
 let at=now,calls=0,release;
 const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock});
 const pending=new Promise(resolve=>{release=resolve});
 try{
  a.acceptGenerationQueue(raw(first));at++;
  a.acceptGenerationQueue(raw(second));b.acceptGenerationQueue(raw(first));
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  const generation=createItineraryGeneration({store:a,clock,durableDrafts:true,researcher:async()=>{calls++;if(calls===1){await pending;throw Error('synthetic failure')}return {activities:[],preview:{trip:{days:[]}}}}});
  const dispatch=createGenerationQueueDispatch({store:a,generation});
  assert.equal(a.nextGenerationQueuedId(),first);
  const work=dispatch.tick();
  assert.deepEqual(await dispatch.tick(),{status:'busy'});
  assert.equal(a.nextGenerationQueuedId(),second);
  release();
  assert.deepEqual(await work,{status:'attempt_failed'});
  assert.equal(generation.jobStatus(first).status,'unknown_outcome');
  assert.deepEqual(await dispatch.tick(),{status:'draft_ready'});
  assert.equal(generation.read(second).trip.days[0].activities[0].start,840);
  assert.deepEqual(await dispatch.tick(),{status:'idle'});
  assert.equal(b.nextGenerationQueuedId(),first);
  assert.equal(calls,2);
 }finally{release();a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});

test('host scheduler executes persisted pending work without a traveler request',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-scheduled-dispatch-')),path=join(dir,'db.sqlite');
 const clock=()=>now;
 let store=openOwnedStore(path,{ownerId:'owner_A',clock}),schedule,calls=0;
 try{
  store.acceptGenerationQueue(raw(first));
  store.close();store=null;store=openOwnedStore(path,{ownerId:'owner_A',clock});
  const generation=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>{calls++;return {activities:[],preview:{trip:{days:[]}}}}});
  const dispatch=createGenerationQueueDispatch({store,generation});
  schedule=startGenerationQueueSchedule({dispatches:[dispatch],intervalMs:100,setTimer:()=>1,clearTimer:()=>{}});
  assert.deepEqual(await schedule.tick(),{draftReady:1,idle:0,busy:0,notTaken:0,failed:0});
  assert.equal(generation.jobStatus(first).status,'draft_ready');
  assert.equal(generation.read(first).trip.days[0].activities[0].start,840);
  assert.equal((await schedule.tick()).idle,1);
  assert.equal(calls,1);
 }finally{await schedule?.stop();store?.close();rmSync(dir,{recursive:true,force:true})}
});

test('trusted startup inventories interrupted jobs once, skips unresolved attempts, and continues pending work',async()=>{
 const calls=[],store={listGenerationRecoveryCandidates(){calls.push('inventory');return [first,second]},nextGenerationQueuedId(){calls.push('pending');return 'queued'}};
 let busy=true,release,entered;
 const gate=new Promise(r=>{release=r}),started=new Promise(r=>{entered=r});
 const generation={async resumeQueued(id){calls.push('resume:'+id);if(id===first){if(busy){busy=false;throw Object.assign(new Error('busy'),{code:'GENERATION_BUSY'})}throw Object.assign(new Error('unknown'),{code:'STAGE_REQUIRES_REVIEW'})}entered();await gate;return {}},async runQueued(id){calls.push('run:'+id);return {}}};
 const dispatch=createGenerationQueueDispatch({store,generation,recoverInterruptedOnStartup:true});
 assert.deepEqual(await dispatch.tick(),{status:'busy'});
 assert.deepEqual(await dispatch.tick(),{status:'attempt_failed'});
 const work=dispatch.tick();
 try{
  await started;
  assert.equal(dispatch.isRunning(second),true);
  assert.deepEqual(await dispatch.tick(),{status:'busy'});
  release();
  assert.deepEqual(await work,{status:'draft_ready'});
 }finally{release();await work}
 assert.deepEqual(await dispatch.tick(),{status:'draft_ready'});
 assert.deepEqual(calls,['inventory','resume:'+first,'resume:'+first,'resume:'+second,'pending','run:queued']);
});
test('startup recovery inventory is owner scoped, excludes legacy and pending jobs and expires without adoption',()=>{
 let at=now;const a=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>at});
 const third='33333333-3333-4333-8333-333333333333';
 try{
  a.acceptGenerationQueue(raw(first));a.takeGenerationExecution(first);
  a.acceptGenerationQueue(raw(second));a.takeGenerationQueue(second);
  a.acceptGenerationQueue(raw(third));
  assert.deepEqual(a.listGenerationRecoveryCandidates(),[first]);
  at+=30*60000;assert.deepEqual(a.listGenerationRecoveryCandidates(),[]);
 }finally{a.close()}
});
test('normal dispatch never inventories interrupted attempts and startup requires explicit worker capability',async()=>{
 const store={nextGenerationQueuedId:()=>null,listGenerationRecoveryCandidates(){throw new Error('unexpected inventory')}};
 const generation={runQueued(){throw new Error('unexpected execution')}};
 const dispatch=createGenerationQueueDispatch({store,generation});
 assert.deepEqual(await dispatch.tick(),{status:'idle'});
 assert.throws(()=>createGenerationQueueDispatch({store,generation,recoverInterruptedOnStartup:true}),/GENERATION_RECOVERY_DISABLED/);
});
