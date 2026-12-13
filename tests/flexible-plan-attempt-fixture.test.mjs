import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';
import {GENERATION_LIMITS} from '../server/itinerary-planner.mjs';
import {flexibleFixtureAttemptAccess} from '../server/flexible-plan-attempt-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';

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
