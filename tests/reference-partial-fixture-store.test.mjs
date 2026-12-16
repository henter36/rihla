import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {createReferenceFixtureHttp} from '../server/reference-fixture-http.mjs';
import {partialReferenceJourney} from '../server/reference-partial-fixture-journey.mjs';
import {readFileSync} from 'node:fs';
import {initializeGenerationJobMetadata,generationJobAccess} from '../server/generation-job-store.mjs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {partialReferenceFixtureAccess} from '../server/reference-partial-fixture-store.mjs';
import {ownedTripRecordReader} from '../server/owned-trip-record-reader.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
const id=sample.draft.requestId,tripId=sample.draft.trip.id,request='synthetic two-day partial reference';
const approval=sample.save;
function rawClaim(value){
 if(Array.isArray(value)){return value.map(item=>rawClaim(item))}
 if(value===null||typeof value!=='object'){return value}
 if(Object.hasOwn(value,'verification')){return {basis:value.basis,citations:[]}}
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['readiness','transitionStatus'].includes(key))
  .map(([key,item])=>[key,rawClaim(item)]));
}
function response(){
 const days=sample.draft.referencePlan.days.map(day=>rawClaim({...day,legs:day.legs.filter(l=>l.status!=='unverified')}));
 const {task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify({schemaVersion:1,result:'plan',days,question:null})}]}]}};
}
function fixture(t){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 db.exec("PRAGMA foreign_keys=ON; CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id)); CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));");
 initializeGenerationJobMetadata(db);
 let at=Date.parse('2026-12-15T10:00:00Z'),context={ownedAppointments:structuredClone(sample.ownedAppointments),expectedDates:{startDate:'2026-12-22',endDate:'2026-12-23'}};
 const access=(ownerId='owner_A',taskVersion=1)=>partialReferenceFixtureAccess(db,{ownerId,clock:()=>at,readContext:()=>context,taskVersion});
 return {db,access,advance:ms=>{at+=ms},change:fn=>{context=fn(context)},clock:()=>at};
}
test('partial draft uses the existing ledger, atomic save, replay and owner-scoped read',t=>{
 const f=fixture(t),a=f.access();
 assert.equal(a.claim(id,request).created,true);
 const pending=a.complete(id,{tripId,request,response:response()});
 assert.equal(pending.trip.referencePlan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(pending.trip.referencePlan.days[1].visits[0].start,600);
 assert.equal(a.claim(id,request).created,false);
 const reopened=f.access();
 assert.deepEqual(reopened.recover(id).trip,pending.trip);
 assert.equal(f.access('owner_B').recover(id),null);
 assert.throws(()=>f.access('owner_B').saveDraft(id,approval),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 assert.throws(()=>a.saveDraft(id,{...approval,saveMode:'planning'}),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 const saved=a.saveDraft(id,approval);
 assert.deepEqual(saved,{status:'itinerary_saved',trip:{id:tripId,revision:2},bookingExecuted:false,readiness:'draft'});
 assert.deepEqual(reopened.saveDraft(id,approval),saved);
 assert.deepEqual(reopened.recover(id).trip.referencePlan,pending.trip.referencePlan);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(a.claim(id,request).created,false);
 assert.throws(()=>a.claim(id,'different'),{code:'GENERATION_REQUEST_ID_REUSED'});
 assert.throws(()=>ownedTripRecordReader(f.db,'owner_A').legacy(tripId));
});
test('changed or lost protected context blocks publication, save and read; no second claim',t=>{
 const f=fixture(t),a=f.access();
 a.claim(id,request);
 f.change(c=>({...c,ownedAppointments:[{...c.ownedAppointments[0],start:885}]}));
 assert.throws(()=>a.complete(id,{tripId,request,response:response()}),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 f.change(c=>({...c,ownedAppointments:structuredClone(sample.ownedAppointments)}));
 a.complete(id,{tripId,request,response:response()});
 f.change(c=>({...c,ownedAppointments:[]}));
 assert.throws(()=>a.recover(id),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 f.change(c=>({...c,ownedAppointments:structuredClone(sample.ownedAppointments)}));
 a.saveDraft(id,approval);
 f.change(c=>({...c,ownedAppointments:[]}));
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.recover(id),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
});
test('expiry, corrupt snapshot and legacy reader cannot authorize a partial draft',t=>{
 const f=fixture(t),a=f.access();
 a.claim(id,request);a.complete(id,{tripId,request,response:response()});
 const legacy=generationJobAccess(f.db,'owner_A',{clock:f.clock});
 assert.throws(()=>legacy.readGenerationDraft(id),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
 const {body}=f.db.prepare('SELECT body FROM owned_generation_drafts').get();
 const damaged=JSON.parse(body);
 damaged.trip.referencePlan.days[0].transitionStatus='unaffected';
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(JSON.stringify(damaged));
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(body);
 f.advance(86400000);
 assert.equal(a.recover(id),null);
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 assert.equal(a.claim(id,request).created,false);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
});

test('partial model, list and internal export preserve draft readiness and omit operational context',t=>{
 const f=fixture(t),a=f.access(),other=f.access('owner_B');
 a.claim(id,request);
 const pending=a.complete(id,{tripId,request,response:response()});
 assert.deepEqual(a.list(),[]);
 assert.equal(a.readModel(tripId),null);
 const projection=a.exportSnapshot();
 assert.deepEqual(projection.generationDrafts,[{requestId:id,expiresAt:new Date(pending.expiresAt).toISOString(),
  trip:{id:tripId,revision:1},referencePlan:pending.trip.referencePlan}]);
 assert.deepEqual(projection.trips,[]);
 assert.deepEqual(other.exportSnapshot(),{trips:[],generationDrafts:[]});
 a.saveDraft(id,approval);
 const model=a.readModel(tripId);
 assert.deepEqual(model,{kind:'private_reference_trip',id:tripId,revision:2,referencePlan:pending.trip.referencePlan});
 const [item]=a.list();
 assert.equal(item.readiness,'draft');
 assert.equal(item.referencePlanVersion,3);
 assert.equal(item.unverifiedLegCount,1);
 assert.equal(item.phase,'before');
 assert.equal(item.travelers,null);
 assert.equal(item.stages.plan.done,0);
 assert.deepEqual(a.exportSnapshot(),{trips:[model],generationDrafts:[]});
 assert.equal(other.readModel(tripId),null);
 assert.deepEqual(other.list(),[]);
 assert.doesNotMatch(JSON.stringify(a.exportSnapshot()),/contextFingerprint|input_fingerprint/);
 f.change(c=>({...c,ownedAppointments:[]}));
 assert.throws(()=>a.readModel(tripId),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.list(),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.exportSnapshot(),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
});

test('synthetic v3 HTTP saves once and reopens with no additional injected generation',async t=>{
 const f=fixture(t),store=f.access();
 let calls=0,authorized=true;
 const scope={authorized:()=>authorized,assertLive(){if(!authorized)throw new Error('SESSION_NOT_LIVE')}};
 const journey=partialReferenceJourney({store,assertLive:scope.assertLive,makeTripId:()=>tripId,
  normalizeRequest:raw=>{
   assert.deepEqual(raw,{requestId:id,consent:true});
   return {requestId:id,request};
  },generate:async()=>{calls++;return response()}});
 const server=createServer(createReferenceFixtureHttp({scope,journey,clock:f.clock,
  readOwnedAppointments:()=>sample.ownedAppointments,summaries:store.list,referenceFixtures:true,partialDrafts:true}));
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 const get=async(path,body,version='3')=>{
  const headers={'Content-Type':'application/json'};
  if(version!==null){headers['X-Rihla-Reference-Plan-Version']=version}
  const res=await fetch(origin+path,{headers,method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
 };
 const start='/itineraries/jobs',draft='/itineraries/'+id,save=draft+'/approve',model='/trips/'+tripId+'/model';
 assert.equal((await get(start,{requestId:id,consent:true},null)).status,409);
 assert.equal((await get(start,{requestId:id,consent:true},'1')).status,409);
 assert.equal(calls,0);
 assert.equal((await get(start,{requestId:id,consent:true})).body.status,'draft_ready');
 const view=await get(draft);
 assert.equal(view.status,200);
 assert.equal(view.body.canApprove,false);
 assert.equal(view.body.canSaveDraft,true);
 assert.equal(view.body.referencePlan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(view.body.referencePlan.days[1].visits[0].start,600);
 assert.equal(view.body.referencePlan.days[0].legs[2].status,'unverified');
 assert.equal((await get(save,{...approval,saveMode:'planning'})).status,409);
 const first=await get(save,approval);
 assert.equal(first.status,201);
 assert.equal(first.body.readiness,'draft');
 assert.deepEqual(await get(save,approval),first);
 assert.equal((await get('/me/trips')).body.trips[0].unverifiedLegCount,1);
 assert.deepEqual((await get(model)).body.referencePlan,view.body.referencePlan);
 assert.equal((await get(start,{requestId:id,consent:true})).body.status,'saved');
 assert.equal(calls,1);
 authorized=false;
 assert.equal((await get(model)).status,401);
 assert.equal(calls,1);
});

test('partial fixture binds the task version to the existing attempt and record',t=>{
 const f=fixture(t),v1=f.access(),v2=f.access('owner_A',2);
 v1.claim(id,request);
 assert.throws(()=>v2.claim(id,request),{code:'GENERATION_REQUEST_ID_REUSED'});
 assert.throws(()=>v2.complete(id,{tripId,request,response:response()}),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
 v1.complete(id,{tripId,request,response:response()});
 assert.throws(()=>v2.recover(id),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 v1.saveDraft(id,approval);
 assert.throws(()=>v2.readModel(tripId),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>v2.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.equal(v1.readModel(tripId).referencePlan.readiness,'draft');
});

test('partial result integrity rejects even a valid-looking changed snapshot before save and after reopen',t=>{
 const f=fixture(t),a=f.access();
 a.claim(id,request);
 const pending=a.complete(id,{tripId,request,response:response()});
 const {body}=f.db.prepare('SELECT body FROM owned_generation_drafts').get();
 const change=JSON.parse(body);
 change.trip.referencePlan.days[1].visits[0].title='عنوان مختلف صالح شكليًا';
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(JSON.stringify(change));
 assert.throws(()=>f.access().recover(id),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.exportSnapshot(),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
 assert.equal(f.db.prepare('SELECT status FROM owned_attempts').get().status,'draft_ready');
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(body+' ');
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(body);
 const receipt=a.saveDraft(id,approval);
 assert.deepEqual(f.access().saveDraft(id,approval),receipt);
 assert.deepEqual(f.access().readModel(tripId).referencePlan,pending.trip.referencePlan);
 const saved=f.db.prepare('SELECT body FROM owned_trips').get().body;
 f.db.prepare('UPDATE owned_trips SET body=?').run(saved+' ');
 assert.throws(()=>a.readModel(tripId),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.list(),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.exportSnapshot(),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.recover(id),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 assert.throws(()=>a.saveDraft(id,approval),{code:'REFERENCE_PARTIAL_RECORD_INVALID'});
 f.db.prepare('UPDATE owned_trips SET body=?').run(saved);
 assert.deepEqual(a.saveDraft(id,approval),receipt);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.doesNotMatch(JSON.stringify(a.exportSnapshot()),/partial_result_fingerprint/);
});

test('lost HTTP save receipt and concurrent retries recover one saved partial trip without redispatch',async t=>{
 const f=fixture(t),store=f.access();
 let calls=0,dropped=false;
 const scope={authorized:()=>true,assertLive(){}};
 const journey=partialReferenceJourney({store,assertLive:scope.assertLive,makeTripId:()=>tripId,
  normalizeRequest:raw=>{
   assert.deepEqual(raw,{requestId:id,consent:true});
   return {requestId:id,request};
  },generate:async()=>{calls++;return response()}});
 const handler=createReferenceFixtureHttp({scope,journey,clock:f.clock,
  readOwnedAppointments:()=>sample.ownedAppointments,summaries:store.list,referenceFixtures:true,partialDrafts:true});
 const save='/itineraries/'+id+'/approve';
 // Lose the actual HTTP response after the first transaction committed.
 // Do not inject an artificial database error or merely ignore the receipt.
 const server=createServer((req,res)=>{
  if(req.method==='POST'&&req.url===save&&!dropped){
   const end=res.end;
   res.end=function(...args){
    if(!dropped&&this.statusCode===201){
     dropped=true;
     this.destroy();
     return this;
    }
    return end.apply(this,args);
   };
  }
  return handler(req,res);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const origin='http://127.0.0.1:'+server.address().port;
 const headers={'Content-Type':'application/json','X-Rihla-Reference-Plan-Version':'3'};
 const send=async(path,body)=>{
  const res=await fetch(origin+path,{headers,method:body===undefined?'GET':'POST',body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
 };
 const raw={requestId:id,consent:true};
 assert.equal((await send('/itineraries/jobs',raw)).body.status,'draft_ready');
 const plan=(await send('/itineraries/'+id)).body.referencePlan;
 await assert.rejects(send(save,approval),TypeError);
 assert.equal(dropped,true);
 const recovered=await send('/itineraries/jobs/'+id);
 assert.deepEqual(recovered,{status:200,body:{requestId:id,status:'saved',savedTripId:tripId}});
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 const retries=await Promise.all(Array.from({length:4},()=>send(save,approval)));
 for(const retry of retries){
  assert.deepEqual(retry,{status:201,body:{status:'itinerary_saved',trip:{id:tripId,revision:2},bookingExecuted:false,readiness:'draft'}});
 }
 assert.equal((await send(save,{...approval,baseRevision:2})).status,409);
 const list=await send('/me/trips');
 assert.equal(list.body.trips.length,1);
 assert.equal(list.body.trips[0].unverifiedLegCount,1);
 assert.deepEqual((await send('/trips/'+tripId+'/model')).body.referencePlan,plan);
 assert.equal((await send('/itineraries/jobs',raw)).body.status,'saved');
 assert.equal(calls,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
});

import {createPartialReferenceDeviceSession} from '../server/reference-partial-device-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {randomUUID} from 'node:crypto';

const removal={tripId,dayId:'d2',visitId:'v5',baseRevision:2,action:'remove'};
function savedForRemoval(t){
 const f=fixture(t),store=f.access();
 store.claim(id,request);
 store.complete(id,{tripId,request,response:response()});
 const initial=store.saveDraft(id,approval);
 const {previewId}=store.removals.preview(removal);
 const input={...removal,previewId,decisionId:randomUUID(),decision:'approve'};
 return {f,store,input,initial};
}
test('removal rollback on receipt failure preserves the original snapshot, digest and preview',t=>{
 const {f,store,input,initial}=savedForRemoval(t);
 const before=store.readModel(tripId);
 f.db.exec("CREATE TRIGGER interrupt_receipt BEFORE UPDATE ON partial_removals BEGIN SELECT RAISE(ABORT,'interrupted'); END");
 assert.throws(()=>store.removals.decide(input),/interrupted/);
 assert.deepEqual(f.access().readModel(tripId),before);
 assert.equal(store.removals.recover({tripId,decisionId:input.decisionId}).outcome,'unknown');
 f.db.exec('DROP TRIGGER interrupt_receipt');
 assert.equal(f.access().removals.decide(input).revision,3);
 assert.deepEqual(store.saveDraft(id,approval),initial);
 assert.throws(()=>store.saveDraft(id,{...approval,baseRevision:2}),{code:'REFERENCE_PARTIAL_SAVE_STALE'});
});
test('removal checks ownership, protection, expiry and integrity before changing a trip',t=>{
 const {f,store,input}=savedForRemoval(t);
 const api=store.removals;
 assert.throws(()=>api.preview({...removal,dayId:'d1',visitId:'v3'}),{code:'PROTECTED_VISIT'});
 assert.throws(()=>api.preview({...removal,ownerId:'owner_A'}),{code:'INVALID_REQUEST'});
 assert.throws(()=>f.access('owner_B').removals.decide(input),{code:'NOT_FOUND'});
 assert.throws(()=>api.decide({...input,visitId:'v6'}),{code:'CONTEXT_CHANGED'});
 f.advance(60000);
 assert.throws(()=>api.decide(input),{code:'PREVIEW_EXPIRED'});
 f.db.exec("UPDATE partial_removals SET expires=expires+60000");
 assert.throws(()=>api.decide(input),{code:'FIXTURE_UNAVAILABLE'});
 assert.equal(store.readModel(tripId).revision,2);
});
test('rejection is final, conflicting decisions fail, late replay returns original receipt',t=>{
 const {f,store,input}=savedForRemoval(t);
 const api=store.removals,reject={...input,decision:'reject'};
 const declined=api.decide(reject);
 assert.equal(declined.revision,2);
 assert.equal(declined.outcome,'declined');
 assert.throws(()=>api.decide(input),{code:'DECISION_CONFLICT'});
 assert.throws(()=>api.decide({...input,decisionId:randomUUID()}),{code:'PREVIEW_CONSUMED'});
 const preview=api.preview(removal),other=api.preview(removal);
 const accept={...input,previewId:preview.previewId,decisionId:randomUUID()};
 const accepted=api.decide(accept);
 assert.throws(()=>api.decide({...accept,previewId:other.previewId,decisionId:randomUUID()}),{code:'REVISION_CONFLICT'});
 f.advance(60001);
 assert.deepEqual(f.access().removals.decide(accept),accepted);
 assert.deepEqual(api.decide(reject),declined);
 assert.equal(store.readModel(tripId).revision,3);
 f.db.exec("UPDATE partial_removals SET result='{}'");
 assert.throws(()=>api.recover({tripId,decisionId:accept.decisionId}),{code:'FIXTURE_UNAVAILABLE'});
});
async function madridHost(t,dropDecision=false){
 const f=fixture(t);
 let live=true;
 const scope={authorized:()=>live,assertLive(){if(!live)throw new Error('expired')}};
 const session=createPartialReferenceDeviceSession({db:f.db,scope,clock:f.clock});
 const server=createServer((req,res)=>{
  if(dropDecision&&req.url==='/reference-partial-fixture/removals/decide'){
   dropDecision=false;
   res.end=()=>res.destroy();
  }
  return session.handler(req,res);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const origin='http://127.0.0.1:'+server.address().port;
 async function call(path,body,status=200,version='3'){
  const res=await fetch(origin+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',
   'X-Rihla-Reference-Plan-Version':version},body:JSON.stringify(body)});
  const value=await res.json();
  assert.equal(res.status,status,JSON.stringify(value));
  return value;
 }
 const [day,last]=sample.draft.referencePlan.days;
 const {date,title,place,start,durationMinutes}=sample.ownedAppointments[0];
 await call('/itineraries/jobs',{requestId:id,destination:'مدريد',startDate:day.date,endDate:last.date,
  travelers:{adults:2,children:0},planning:{basePlace:day.startPlace.name,zone:day.zone,mode:'walk',start:day.start,end:day.end},
  activityPreferences:{interests:['culture'],maxDailyActivities:5},
  fixedAppointments:[{date,title,place,start,duration:durationMinutes}],consent:true});
 const save='/itineraries/'+id+'/approve';
 const initial=await call(save,approval,201);
 const edit=(name,...args)=>call('/reference-partial-fixture/removals/'+name,...args);
 return {call,edit,save,initial,session,expire:()=>{live=false}};
}
test('Madrid device HTTP previews, approves once and recovers the same receipt without redispatch',async t=>{
 const {call,edit,save,initial,session,expire}=await madridHost(t);
 const tripId=initial.trip.id,model='/trips/'+tripId+'/model';
 const before=await call(model),request={...removal,tripId};
 await edit('preview',request,400,'2');
 await edit('preview',{...request,dayId:'d1',visitId:'v3'},422);
 const preview=await edit('preview',request);
 assertSchema('ReferenceRemovalPreviewV3Proposed',preview);
 assert.deepEqual(preview.before,before.referencePlan.days[1]);
 assert.deepEqual(await call(model),before);
 const lookup={tripId,decisionId:randomUUID()};
 const input={...request,...lookup,previewId:preview.previewId,decision:'approve'};
 assert.equal((await edit('recover',lookup)).outcome,'unknown');
 const [first,retry]=await Promise.all([edit('decide',input),edit('decide',input)]);
 assert.deepEqual(first,retry);
 assertSchema('ReferenceRemovalReceiptV3Proposed',first);
 assert.deepEqual(await edit('recover',lookup),first);
 const after=await call(model);
 assert.equal(after.revision,3);
 assert.deepEqual(after.referencePlan.days,[before.referencePlan.days[0],preview.after]);
 assert.equal(after.referencePlan.days[0].visits[2].start,870);
 assert.equal(preview.after.legs[0].durationMinutes,null);
 assert.deepEqual(preview.after.visits,[preview.before.visits[1]]);
 assert.deepEqual(await call(save,approval,201),initial);
 assert.equal((await call('/me/trips')).trips[0].unverifiedLegCount,2);
 assert.equal(session.generationCalls(),1);
 expire();
 assert.deepEqual(await edit('recover',lookup,401),{error:'UNAUTHORIZED'});
});
test('lost approval response can be looked up after a later change without rolling the trip back',async t=>{
 const {call,edit,initial,session}=await madridHost(t,true);
 const tripId=initial.trip.id;
 const first={...removal,tripId};
 const {previewId}=await edit('preview',first);
 const decisionId=randomUUID();
 const request={...first,previewId,decisionId,decision:'approve'};
 await assert.rejects(edit('decide',request),TypeError);
 const recovered=await edit('recover',{tripId,decisionId});
 assert.equal(recovered.revision,3);
 const next={...first,dayId:'d1',visitId:'v1',baseRevision:3};
 const preview=await edit('preview',next);
 const later=await edit('decide',{...next,previewId:preview.previewId,decisionId:randomUUID(),decision:'approve'});
 assert.equal(later.revision,4);
 assert.deepEqual(await edit('decide',request),recovered);
 assert.deepEqual(await edit('recover',{tripId,decisionId}),recovered);
 const model=await call('/trips/'+tripId+'/model');
 assert.equal(model.revision,4);
 assert.deepEqual(model.referencePlan.days[0],preview.after);
 assert.equal(session.generationCalls(),1);
});

import {withoutPartialVisit} from '../server/reference-partial-draft.mjs';
test('removing lunch replaces only obsolete warnings and keeps the protected palace at 14:30',t=>{
 const {store}=savedForRemoval(t);
 const input={...removal,dayId:'d1',visitId:'v2'};
 const original=store.readModel(tripId).referencePlan;
 const {before,after,previewId}=store.removals.preview(input);
 assert.deepEqual(after.visits[1],before.visits[2]);
 assert.equal(after.visits[1].start,870);
 const gap=after.legs[1];
 assert.equal(gap.fromId,'v1');
 assert.equal(gap.toId,'v3');
 assert.equal(gap.status,'unverified');
 store.removals.decide({...input,previewId,decisionId:randomUUID(),decision:'approve'});
 const saved=store.readModel(tripId).referencePlan;
 assert.deepEqual(saved.days,[after,original.days[1]]);
 assert.deepEqual(saved.issues.filter(i=>i.code==='LEG_MISSING').map(i=>i.activityId),[gap.id]);
 const warning=activityId=>({dayId:'d1',activityId,code:'LEG_REVIEW_REQUIRED',note:'synthetic warning',requiresTravelerInput:false});
 const retained=[warning('v3'),warning(null)];
 original.issues.push(warning('v2'),warning(before.legs[1].id),warning(before.legs[2].id),...retained);
 const context={ownedAppointments:sample.ownedAppointments,expectedDates:{startDate:'2026-12-22',endDate:'2026-12-23'}};
 const changed=withoutPartialVisit(original,'d1','v2',context);
 assert.deepEqual(changed.issues,[...saved.issues.filter(i=>i.code!=='LEG_MISSING'),...retained,
  ...saved.issues.filter(i=>i.code==='LEG_MISSING')]);
});

test('HTTP distinguishes changed appointment from corrupt storage without consuming the preview',async t=>{
 const {f,store,input}=savedForRemoval(t);
 const scope={authorized:()=>true,assertLive(){}};
 const server=createServer(createReferenceFixtureHttp({scope,journey:{saveDraft:store.saveDraft},clock:f.clock,
  readOwnedAppointments:()=>sample.ownedAppointments,summaries:store.list,removals:store.removals,referenceFixtures:true,partialDrafts:true}));
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const decide=async()=>{
  const res=await fetch('http://127.0.0.1:'+server.address().port+'/reference-partial-fixture/removals/decide',{
   method:'POST',headers:{'X-Rihla-Reference-Plan-Version':'3','Content-Type':'application/json'},body:JSON.stringify(input)});
  return [res.status,await res.json()];
 };
 f.change(c=>({...c,ownedAppointments:c.ownedAppointments.map(a=>({...a,start:a.start+15}))}));
 assert.deepEqual(await decide(),[409,{error:'CONTEXT_CHANGED'}]);
 f.change(c=>({...c,ownedAppointments:structuredClone(sample.ownedAppointments)}));
 const original=f.db.prepare('SELECT body FROM owned_trips WHERE id=?').get(tripId).body;
 const update=f.db.prepare('UPDATE owned_trips SET body=? WHERE id=?');
 update.run(original+' ',tripId);
 assert.deepEqual(await decide(),[503,{error:'FIXTURE_UNAVAILABLE'}]);
 update.run(original,tripId);
 assert.equal(store.readModel(tripId).revision,2);
 assert.equal((await decide())[0],200);
});
