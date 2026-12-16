import test from 'node:test';
import {assertSchema} from './contract-response-check.mjs';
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

const removal={tripId,dayId:'d2',visitId:'v5',action:'remove',baseRevision:2};
const decisionId='44444444-4444-4444-8444-444444444444';
const anotherDecision='55555555-5555-4555-8555-555555555555';
function savedRemoval(t){
 const f=fixture(t),a=f.access();
 a.claim(id,request);a.complete(id,{tripId,request,response:response()});
 const originalReceipt=a.saveDraft(id,approval);
 return {f,a,originalReceipt,original:a.readModel(tripId)};
}
const decideRemoval=(preview,decision='approve',identity=decisionId)=>({...removal,previewId:preview.previewId,decisionId:identity,decision});
test('removal preview and approval edit only the saved v3 day, with original save and independent decision receipts',t=>{
 const {f,a,original,originalReceipt}=savedRemoval(t);
 const preview=a.removals.preview(removal);
 assert.deepEqual(a.readModel(tripId),original);
 assert.deepEqual(preview.before,original.referencePlan.days[1]);
 assert.equal(preview.unverifiedBefore,1);
 assert.equal(preview.unverifiedAfter,2);
 assert.deepEqual(preview.after.visits,[preview.before.visits[1]]);
 assert.deepEqual(preview.after.legs[1],preview.before.legs[2]);
 const gap=preview.after.legs[0];
 assert.deepEqual([gap.fromId,gap.toId,gap.mode,gap.departAt,gap.arriveAt,gap.durationMinutes],
  ['d2:start','v6',null,null,null,null]);
 const input=decideRemoval(preview);
 assert.deepEqual(a.removals.recover({tripId,decisionId}),{tripId,decisionId,outcome:'unknown'});
 const receipt=a.removals.decide(input);
 assert.deepEqual(receipt,{...input,outcome:'saved',revision:3,bookingExecuted:false,readiness:'draft'});
 const reopened=f.access(),model=reopened.readModel(tripId);
 assert.equal(model.revision,3);
 assert.deepEqual(model.referencePlan.days,[original.referencePlan.days[0],preview.after]);
 assert.equal(model.referencePlan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(reopened.list()[0].unverifiedLegCount,2);
 assert.deepEqual(reopened.saveDraft(id,approval),originalReceipt);
 assert.deepEqual(reopened.removals.recover({tripId,decisionId}),receipt);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_attempts').get().n,1);
 // Advance both time and revision; the earlier receipt is historical.
 const input2={...removal,visitId:'v6',baseRevision:3},p2=reopened.removals.preview(input2);
 reopened.removals.decide({...input2,previewId:p2.previewId,decisionId:anotherDecision,decision:'approve'});
 f.advance(31*60000);
 assert.equal(reopened.readModel(tripId).revision,4);
 assert.deepEqual(reopened.removals.decide(input),receipt);
 assert.deepEqual(reopened.removals.recover({tripId,decisionId}),receipt);
 assert.deepEqual(reopened.saveDraft(id,approval),originalReceipt);
});
test('decline consumes a preview without touching the saved body; repeated or competing decisions are distinguished',t=>{
 const {a,original}=savedRemoval(t);
 const preview=a.removals.preview(removal),input=decideRemoval(preview,'reject');
 const result=a.removals.decide(input);
 assert.deepEqual(result,{...input,outcome:'declined',revision:2,bookingExecuted:false,readiness:'draft'});
 assert.deepEqual(a.readModel(tripId),original);
 assert.deepEqual(a.removals.decide(input),result);
 assert.throws(()=>a.removals.decide({...input,decision:'approve'}),{code:'DECISION_CONFLICT'});
 assert.throws(()=>a.removals.decide({...input,decisionId:anotherDecision}),{code:'PREVIEW_CONSUMED'});
});
test('removal denies wrong owner, protected visit, malformed input, stale revision and expired preview',t=>{
 const {f,a,original}=savedRemoval(t),other=f.access('owner_B');
 const p=a.removals.preview(removal),input=decideRemoval(p);
 for(const operation of [()=>other.removals.preview(removal),()=>other.removals.decide(input),
  ()=>other.removals.recover({tripId,decisionId})])assert.throws(operation,{code:'NOT_FOUND'});
 assert.throws(()=>a.removals.preview({...removal,dayId:'d1',visitId:'v3'}),{code:'PROTECTED_VISIT'});
 assert.throws(()=>a.removals.preview({...removal,visitId:'v3'}),{code:'NOT_FOUND'});
 assert.throws(()=>a.removals.preview({...removal,after:p.after}),{code:'INVALID_REQUEST'});
 assert.throws(()=>a.removals.preview({...removal,baseRevision:1}),{code:'REVISION_CONFLICT'});
 f.advance(30*60000);
 assert.throws(()=>a.removals.decide(input),{code:'PREVIEW_EXPIRED'});
 assert.deepEqual(a.readModel(tripId),original);
});
test('a different preview cannot overwrite a newer trip and changed context cannot authorize a first decision',t=>{
 const {f,a}=savedRemoval(t),p=a.removals.preview(removal);
 const competitor=a.removals.preview(removal);
 f.change(c=>({...c,ownedAppointments:c.ownedAppointments.map(n=>({...n,start:n.start+15}))}));
 assert.throws(()=>a.removals.decide(decideRemoval(p)),{code:'CONTEXT_CHANGED'});
 f.change(c=>({...c,ownedAppointments:c.ownedAppointments.map(n=>({...n,start:n.start-15}))}));
 a.removals.decide(decideRemoval(p));
 assert.throws(()=>a.removals.decide(decideRemoval(competitor,'approve',anotherDecision)),{code:'REVISION_CONFLICT'});
});
test('removal rollback restores trip, fingerprint and preview after receipt write failure',t=>{
 const {f,a,original}=savedRemoval(t),p=a.removals.preview(removal),input=decideRemoval(p);
 f.db.exec("CREATE TRIGGER fail_receipt BEFORE INSERT ON partial_removal_receipts BEGIN SELECT RAISE(ABORT,'test write failure'); END;");
 assert.throws(()=>a.removals.decide(input));
 assert.deepEqual(a.readModel(tripId),original);
 assert.deepEqual(a.removals.recover({tripId,decisionId}),{tripId,decisionId,outcome:'unknown'});
 f.db.exec('DROP TRIGGER fail_receipt');
 assert.equal(a.removals.decide(input).revision,3);
});
test('removal integrity rejects valid-looking preview and receipt corruption',t=>{
 const {f,a,original}=savedRemoval(t),p=a.removals.preview(removal),input=decideRemoval(p);
 const body=f.db.prepare('SELECT body FROM partial_removal_previews').get().body;
 const corrupted=JSON.parse(body);corrupted.view.after.visits[0].title='عنوان مختلف';
 f.db.prepare('UPDATE partial_removal_previews SET body=?').run(JSON.stringify(corrupted));
 assert.throws(()=>a.removals.decide(input),{code:'FIXTURE_UNAVAILABLE'});
 assert.deepEqual(a.readModel(tripId),original);
 f.db.prepare('UPDATE partial_removal_previews SET body=?').run(body);
 const receipt=a.removals.decide(input),receiptBody=f.db.prepare('SELECT body FROM partial_removal_receipts').get().body;
 f.db.prepare('UPDATE partial_removal_receipts SET body=?').run(JSON.stringify({...receipt,revision:4}));
 assert.throws(()=>a.removals.decide(input),{code:'FIXTURE_UNAVAILABLE'});
 assert.throws(()=>a.removals.recover({tripId,decisionId}),{code:'FIXTURE_UNAVAILABLE'});
 f.db.prepare('UPDATE partial_removal_receipts SET body=?').run(receiptBody);
 assert.deepEqual(a.removals.recover({tripId,decisionId}),receipt);
});

test('v3 removal HTTP round-trip uses the approved schemas, recovers lost decision and never redispatches',async t=>{
 const {f,a,original}=savedRemoval(t);
 let live=true;
 const scope={authorized:()=>live,assertLive(){if(!live)throw new Error('not live')}};
 let generations=0,dropped=false;
 const journey=partialReferenceJourney({store:a,assertLive:scope.assertLive,makeTripId:()=>tripId,
  normalizeRequest:()=>({requestId:id,request}),generate:async()=>{generations++;return response()}});
 const handler=createReferenceFixtureHttp({scope,journey,clock:f.clock,
  readOwnedAppointments:()=>sample.ownedAppointments,summaries:a.list,referenceFixtures:true,partialDrafts:true});
 const server=createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/reference-partial-fixture/removals/decide'&&!dropped){
   const end=res.end;
   res.end=function(...args){
    if(!dropped&&this.statusCode===200){dropped=true;this.destroy();return this}
    return end.apply(this,args);
   };
  }
  return handler(req,res);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const origin='http://127.0.0.1:'+server.address().port;
 const call=async(path,body,version='3')=>{
  const res=await fetch(origin+path,{method:body===undefined?'GET':'POST',
   headers:{'Content-Type':'application/json','X-Rihla-Reference-Plan-Version':version},
   body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
 };
 const path='/reference-partial-fixture/removals/';
 live=false;
 assert.deepEqual(await call(path+'preview',removal),{status:401,body:{error:'UNAUTHORIZED'}});
 live=true;
 assert.deepEqual(await call(path+'preview',removal,'2'),{status:400,body:{error:'INVALID_REQUEST'}});
 assert.deepEqual(await call(path+'preview',{...removal,dayId:'d1',visitId:'v3'}),{status:422,body:{error:'PROTECTED_VISIT'}});
 const {body:p,status}=await call(path+'preview',removal);
 assert.equal(status,200);assertSchema('ReferenceRemovalPreviewV3Proposed',p);
 const lookup={tripId,decisionId};
 const unknown=await call(path+'recover',lookup);
 assert.equal(unknown.status,200);assertSchema('ReferenceRemovalUnknownV3Proposed',unknown.body);
 const input=decideRemoval(p);
 // Destroy the actual HTTP response after the transaction, not merely
 // discard a received receipt. Recovery must be sufficient on its own.
 await assert.rejects(call(path+'decide',input),TypeError);
 assert.equal(dropped,true);
 const recovered=await call(path+'recover',lookup);
 assert.equal(recovered.status,200);assertSchema('ReferenceRemovalReceiptV3Proposed',recovered.body);
 assert.equal(recovered.body.outcome,'saved');
 const model=await call('/trips/'+tripId+'/model');
 assert.equal(model.body.revision,3);
 assert.deepEqual(model.body.referencePlan.days,[original.referencePlan.days[0],p.after]);
 assert.equal(generations,0);
 assert.deepEqual(await call(path+'decide',{...input,decision:'reject'}),{status:409,body:{error:'DECISION_CONFLICT'}});
});

test('removing the visit before a protected appointment replaces only its adjacent legs and warnings',t=>{
 const {a,original}=savedRemoval(t);
 const input={...removal,dayId:'d1',visitId:'v2'};
 const p=a.removals.preview(input);
 assert.deepEqual(p.before.visits.filter(v=>v.id!=='v2'),p.after.visits);
 assert.equal(p.after.visits.find(v=>v.kind==='protected').start,870);
 const gap=p.after.legs.find(l=>l.status==='unverified');
 assert.deepEqual([gap.fromId,gap.toId],['v1','v3']);
 assert.equal(p.unverifiedAfter,1);
 a.removals.decide({...input,previewId:p.previewId,decisionId,decision:'approve'});
 const plan=a.readModel(tripId).referencePlan;
 assert.deepEqual(plan.days[1],original.referencePlan.days[1]);
 assert.deepEqual(plan.issues.filter(i=>i.code==='LEG_MISSING').map(i=>i.activityId),[gap.id]);
});
