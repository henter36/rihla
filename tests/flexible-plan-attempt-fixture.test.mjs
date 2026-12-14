import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';
import {GENERATION_LIMITS} from '../server/itinerary-planner.mjs';
import {flexibleFixtureAttemptAccess} from '../server/flexible-plan-attempt-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
import {flexibleFixtureAccess} from '../server/unified-flexible-fixture-store.mjs';
import {readUnifiedSavedFixture} from '../server/unified-saved-fixture-reader.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-flexible.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-13T06:00:00Z');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,UNIQUE(owner_id,id));
 CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
 initializeGenerationJobMetadata(db);
 const request=structuredClone(sample.request);
 const trusted={request:structuredClone(request),selectedPlaces:[],protectedBookings:[],fixedAppointments:[]};
 const model={schemaVersion:1,result:'flexible',plan:structuredClone(sample.flexible.plan),uncertainties:[],question:null};
 let at=now,attempts=0;
 const response=()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(model)}]}]});
 const options={ownerId:'fixture-A',clock:()=>at,readAuthorizedContext:()=>trusted,readObservations:()=>[],
  fetcher:async()=>{attempts++;return {ok:true,json:async()=>response()}}};
 return {db,request,trusted,model,options,access:()=>flexibleFixtureAttemptAccess(db,options),
  calls:()=>attempts,advance:ms=>{at+=ms}};
}
test('model result is durably associated with attempt and recovered without another provider call',async t=>{
 const f=fixture(t),a=f.access();
 const result=await a.start(f.request);
 assert.equal(result.status,'draft_ready');
 assertSchema('UnifiedTripOutcomeProposed',result.outcome);
 const stored=f.db.prepare('SELECT body FROM owned_generation_drafts').get();
 const snapshot=JSON.parse(stored.body);
 assert.equal(snapshot.kind,'unified_flexible_fixture');
 assert.equal(snapshot.request.authorizationRef,null);
 assert.ok(!stored.body.includes(f.request.authorizationRef));
 assert.deepEqual(snapshot.outcome,result.outcome);
 const reopened=f.access();
 assert.deepEqual(reopened.recover(f.request),result);
 assert.deepEqual(await reopened.start(f.request),result);
 assert.equal(f.calls(),1);
});
test('concurrent retry never dispatches a second model call',async t=>{
 const f=fixture(t),a=f.access();
 const first=a.start(f.request);
 const repeated=await a.start(f.request);
 assert.equal(repeated.status,'unknown_outcome');
 assert.equal((await first).status,'draft_ready');
 assert.equal(f.calls(),1);
});
test('changed request identity or revoked consent cannot recover an old result',async t=>{
 const f=fixture(t),a=f.access();
 await a.start(f.request);
 const changed=structuredClone(f.request);changed.context.messages=[{text:'تعديل اصطناعي'}];
 f.trusted.request=changed;
 await assert.rejects(a.start(changed),{code:'GENERATION_REQUEST_ID_REUSED'});
 f.trusted.request={...f.request,authorizationRef:null};
 assert.throws(()=>a.recover(f.request),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 assert.equal(f.calls(),1);
});
test('expired result is not regenerated on retry',async t=>{
 const f=fixture(t),a=f.access();
 await a.start(f.request);
 f.advance(GENERATION_LIMITS.ttlMinutes*60000);
 assert.equal((await a.start(f.request)).status,'unavailable');
 assert.equal(f.calls(),1);
});
test('a clarification is recovered without creating a trip or retrying the model',async t=>{
 const f=fixture(t),a=f.access();
 Object.assign(f.model,{result:'needs_input',plan:null,question:{field:'destination',question:'وجهة الاختبار؟',reason:'سبب اصطناعي'}});
 const result=await a.start(f.request);
 assert.equal(result.status,'clarification');
 assert.equal(result.tripId,null);
 assertSchema('UnifiedTripOutcomeProposed',result.outcome);
 assert.deepEqual(await f.access().start(f.request),result);
 assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,0);
});
test('a failed write rolls back the publication and leaves the attempt non-retriable',async t=>{
 const f=fixture(t),a=f.access();
 f.db.exec("CREATE TRIGGER fail_fixture_draft BEFORE INSERT ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'fixture write failure'); END");
 await assert.rejects(a.start(f.request),/fixture write failure/);
 assert.equal(f.db.prepare('SELECT status FROM owned_attempts').get().status,'started');
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal((await a.start(f.request)).status,'unknown_outcome');
 assert.equal(f.calls(),1);
});

test('a protected fact changed after claim but before dispatch is not sent',async t=>{
 const f=fixture(t);
 f.request.context.protectedBookingRefs=['fixture-b'];
 f.trusted.request=structuredClone(f.request);
 let reads=0;
 f.options.readAuthorizedContext=()=>({...f.trusted,protectedBookings:[{ref:'fixture-b',text:++reads===1?'Original synthetic stay':'Changed synthetic stay'}]});
 await assert.rejects(f.access().start(f.request),{code:'FLEXIBLE_FIXTURE_CONTEXT_MISMATCH'});
 assert.equal(f.calls(),0);
 assert.equal(f.db.prepare('SELECT status FROM owned_attempts').get().status,'started');
});

const lifecycle=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
function connectedFixture(t){
 const f=fixture(t);
 f.request.context=structuredClone(lifecycle.savedFlexible.context);
 f.trusted.request=structuredClone(f.request);
 f.model.plan=structuredClone(lifecycle.savedFlexible.plan);
 const source={id:'synthetic-source',url:'https://example.org/fixture',title:'Fixture',retrievedAt:new Date(now).toISOString(),text:'Synthetic visit'};
 f.model.plan.experiences=[{title:'Fixture experience',stopId:f.model.plan.stops[0].id,reason:'Fixture',citations:[{url:source.url,quote:source.text}]}];
 f.options.readObservations=()=>[source];
 const saved=()=>flexibleFixtureAccess(f.db,{ownerId:f.options.ownerId,clock:f.options.clock});
 const read=tripId=>readUnifiedSavedFixture(f.db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(f.options.ownerId,tripId))?.trip;
 return {...f,saved,read};
}
async function generateAndSave(f){
 const draft=await f.access().start(f.request);
 assert.equal(draft.status,'draft_ready');
 assert.deepEqual(f.access().recover(f.request),draft);
 const save={requestId:f.request.requestId,draftId:draft.outcome.draftId,resultRevision:draft.outcome.revision,tripId:null,baseRevision:null};
 assertSchema('UnifiedTripSaveProposed',save);
 const trip=f.saved().saveFirst(save);
 assert.deepEqual(f.read(trip.id),trip);
 assert.deepEqual(f.saved().saveFirst(save),trip);
 assert.deepEqual(await f.access().start(f.request),{status:'saved',tripId:trip.id});
 assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.deepEqual(trip.context,f.request.context);
 assert.deepEqual(trip.timing,f.request.timing);
 assert.deepEqual(trip.plan,draft.outcome.plan);
 assert.deepEqual(trip.sources,draft.outcome.sources);
 assert.ok(!JSON.stringify(trip).includes(f.request.authorizationRef));
 return trip;
}
function seedConversionPreview(f,trip){
 const conversion={...lifecycle.conversion,tripId:trip.id,draftId:trip.draftId,baseRevision:trip.revision};
 const preview={...structuredClone(lifecycle.preview),tripId:trip.id,draftId:trip.draftId,
  baseRevision:trip.revision,protectedBookingRefs:trip.context.protectedBookingRefs};
 const decision={...lifecycle.approve,tripId:trip.id,baseRevision:trip.revision};
 const expires=now+GENERATION_LIMITS.ttlMinutes*60000;
 // A precomputed synthetic dated preview: no dated-model dispatch or booking.
 f.db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
  .run(f.options.ownerId,conversion.requestId,now,'synthetic-conversion',trip.id,trip.revision,expires);
 f.db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)')
  .run(f.options.ownerId,conversion.requestId,expires,JSON.stringify({kind:'unified_conversion_fixture',version:1,baseSnapshot:trip,conversion,preview}));
 return {conversion,preview,decision};
}
test('connected fixture generates, recovers, saves and reads the same trip then approves a dated preview',async t=>{
 const f=connectedFixture(t),trip=await generateAndSave(f);
 assert.deepEqual(trip.plan.experiences[0].sourceIds,['synthetic-source']);
 assert.equal(trip.timing.startDate,null);
 assert.equal(trip.timing.endDate,null);
 const {conversion,preview,decision}=seedConversionPreview(f,trip);
 assert.deepEqual(f.read(trip.id),trip);
 const converted=f.saved().decideConversion(conversion.requestId,decision);
 assert.equal(converted.status,'approved');
 assert.equal(converted.trip.id,trip.id);
 assert.equal(converted.trip.draftId,trip.draftId);
 assert.equal(converted.trip.revision,trip.revision+1);
 assert.deepEqual(converted.trip.context,trip.context);
 assert.deepEqual(converted.trip.journey,preview.journey);
 assert.deepEqual(f.read(trip.id),converted.trip);
 assert.deepEqual(f.saved().decideConversion(conversion.requestId,decision),converted);
 assert.equal(f.calls(),1);
 assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 assert.equal(flexibleFixtureAccess(f.db,{ownerId:'fixture-B',clock:f.options.clock}).read(trip.id),null);
});
test('rejecting a dated preview after generation and save retains the original flexible trip',async t=>{
 const f=connectedFixture(t),trip=await generateAndSave(f);
 const {conversion,decision}=seedConversionPreview(f,trip);
 const result=f.saved().decideConversion(conversion.requestId,{...decision,decision:'reject'});
 assert.deepEqual(result,{status:'rejected',trip});
 assert.deepEqual(f.read(trip.id),trip);
 assert.equal(f.calls(),1);
});

const require=createRequire(import.meta.url);
const tripRequest=require('../mobile/ui/trip-request-model.cjs');
const unifiedClient=require('../mobile/ui/unified-trip-client.cjs');
const account={origin:'الرياض',adults:2,children:1,ages:[null]};
function clientRequest(when){
 let request=tripRequest.setField(tripRequest.newRequest({id:'synthetic-client',now}),'destination','إسبانيا');
 if(when!==null){request=tripRequest.setField(request,'when',when)}
 return request;
}
function clientBody(request){
 const approved=tripRequest.grantConsent(request,account,now);
 const built=unifiedClient.toUnifiedRequest(approved,account,{requestId:sample.request.requestId,authorizationRef:'synthetic-client-authorization'});
 assert.equal(built.ok,true,JSON.stringify(built.errors));
 assertSchema('UnifiedTripRequestProposed',built.body);
 return built.body;
}
test('actual app request builder and plan view round-trip through the merged flexible backend for all four timing choices',async t=>{
 const cases=[
  {when:null,start:null,end:null,season:null,window:null},
  {when:{mode:'dates',start:'2027-01-14'},start:'2027-01-14',end:null,season:null,window:null},
  {when:{mode:'dates',end:'2027-01-19'},start:null,end:'2027-01-19',season:null,window:null},
  {when:{mode:'month',month:'يناير',length:'أسبوع'},start:null,end:null,season:'يناير',window:null},
  {when:{mode:'holiday',holiday:{id:'fixture-holiday',name:'إجازة اختبار',days:9,start:'2027-01-10',end:'2027-01-18'}},start:null,end:null,season:null,window:{startDate:'2027-01-10',endDate:'2027-01-18',label:'إجازة اختبار',source:'holiday'}}
 ];
 for(const item of cases){
  const f=connectedFixture(t);
  f.request=clientBody(clientRequest(item.when));
  f.trusted.request=structuredClone(f.request);
  const draft=await f.access().start(f.request);
  const view=unifiedClient.flexiblePlanView(draft.outcome);
  assert.equal(view.kind,'flexible');
  assert.equal(view.cost,null);
  assert.equal(view.stops[0].experiences[0].sourced,true);
  const saved=await generateAndSave(f);
  assert.equal(saved.timing.startDate,item.start);
  assert.equal(saved.timing.endDate,item.end);
  assert.equal(saved.timing.season,item.season);
  assert.deepEqual(saved.timing.window,item.window);
  assert.deepEqual(unifiedClient.flexiblePlanView(f.read(saved.id)),view);
  assert.equal(f.calls(),1);
 }
});
test('client consent for old values cannot produce an approved new body or recover an old backend draft',async t=>{
 const f=connectedFixture(t),request=clientRequest(null);
 f.request=clientBody(request);
 f.trusted.request=structuredClone(f.request);
 await f.access().start(f.request);
 const approved=tripRequest.grantConsent(request,account,now);
 const changed=tripRequest.setField(approved,'destination','وجهة اختبار أخرى');
 const ids={requestId:f.request.requestId,authorizationRef:f.request.authorizationRef};
 assert.equal(unifiedClient.toUnifiedRequest(changed,account,ids).ok,false);
 const changedBody=clientBody(changed);
 await assert.rejects(f.access().start(changedBody),{code:'FLEXIBLE_FIXTURE_AUTHORIZATION_REQUIRED'});
 assert.equal(f.calls(),1);
});
