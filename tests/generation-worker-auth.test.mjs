import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createSessionScope} from '../server/session-scope.mjs';
import {generationWorkerStore} from '../server/generation-worker-auth.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {createGenerationQueueDispatch} from '../server/generation-queue-dispatch.mjs';
const id='11111111-1111-4111-8111-111111111111',now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now;
const raw={requestId:id,destination:'City',startDate:'2027-01-02',endDate:'2027-01-02',planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date:'2027-01-02',title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-worker-auth-')),path=join(dir,'db.sqlite'),sessions=openSessions(path,{clock});
 sessions.provision('owner_A');sessions.provision('owner_B');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock}),b=openOwnedStore(path,{ownerId:'owner_B',clock});
 t.after(()=>{a.close();b.close();sessions.close();rmSync(dir,{recursive:true,force:true})});
 const credential=sessions.issue('owner_A'),scope=createSessionScope({resolve:sessions.resolve,ownerId:'owner_A'});
 const guarded=scope.guardStore(a);
 const worker=generationWorkerStore({store:a,ownerId:'owner_A',isAccountLive:sessions.isAccountLive});
 scope.run(credential.token,()=>guarded.acceptGenerationQueue(raw));
 b.acceptGenerationQueue(raw);
 return {a,b,sessions,credential,scope,guarded,worker};
}
test('accepted job can finish after logout without reusing session token or gaining unrelated permissions',async t=>{
 const {a,b,sessions,credential,scope,guarded,worker}=setup(t);
 assert.equal(worker.acceptGenerationQueue,undefined);assert.equal(worker.createGeneratedTrip,undefined);assert.equal(worker.get,undefined);
 assert.throws(()=>guarded.readGenerationJob(id),{code:'SESSION_NOT_LIVE'});
 sessions.revoke(credential.token);
 assert.throws(()=>scope.run(credential.token,()=>guarded.readGenerationJob(id)),{code:'SESSION_NOT_LIVE'});
 let calls=0;
 const generation=createItineraryGeneration({store:worker,clock,durableDrafts:true,researcher:async()=>{calls++;return {activities:[],preview:{trip:{days:[]}}}}});
 const dispatch=createGenerationQueueDispatch({store:worker,generation});
 assert.deepEqual(await dispatch.tick(),{status:'draft_ready'});
 assert.equal(a.readGenerationDraft(id).snapshot.trip.days[0].activities[0].start,840);
 assert.equal(b.isGenerationQueued(id),true);
 assert.equal(calls,1);
});
test('disabled account cannot dispatch or complete accepted work',async t=>{
 const {a,b,sessions,worker}=setup(t);
 let release,started,calls=0;
 const gate=new Promise(r=>{release=r}),entered=new Promise(r=>{started=r});
 const generation=createItineraryGeneration({store:worker,clock,durableDrafts:true,researcher:async()=>{calls++;started();await gate;return {activities:[],preview:{trip:{days:[]}}}}});
 const dispatch=createGenerationQueueDispatch({store:worker,generation});
 const work=dispatch.tick();
 try{
  await entered;sessions.disable('owner_A');
  release();
  assert.deepEqual(await work,{status:'attempt_failed'});
  assert.equal(a.readGenerationDraft(id),null);
  await assert.rejects(dispatch.tick(),{code:'GENERATION_WORKER_NOT_AUTHORIZED'});
  assert.equal(b.isGenerationQueued(id),true);
  assert.equal(calls,1);
 }finally{release();await work}
});
test('account disabled before worker starts never contacts researcher',async t=>{
 const {a,sessions,worker}=setup(t);
 sessions.disable('owner_A');
 let calls=0;
 const generation=createItineraryGeneration({store:worker,clock,durableDrafts:true,researcher:async()=>{calls++;throw Error('unexpected')}});
 const dispatch=createGenerationQueueDispatch({store:worker,generation});
 await assert.rejects(dispatch.tick(),{code:'GENERATION_WORKER_NOT_AUTHORIZED'});
 assert.equal(a.isGenerationQueued(id),true);assert.equal(calls,0);
});
