// Executed in fresh Node processes. The only input data is the public example.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openBackgroundProofDatabase} from '../../server/unified-fixture-database.mjs';
import {createDatedFixtureSession} from '../../server/unified-dated-fixture-context.mjs';
import {datedFixtureAccess} from '../../server/unified-dated-fixture-store.mjs';
import {GENERATION_LIMITS} from '../../server/itinerary-planner.mjs';

const [phase,directory]=process.argv.slice(2);
const source=new URL('../../contracts/examples/proposed/unified-dated-destination.json',import.meta.url);
const {draft,request,save}=JSON.parse(readFileSync(source,'utf8'));
const ownerId='synthetic_owner';
const start=Date.parse('2026-12-20T12:00:00Z');
const expiry=start+GENERATION_LIMITS.ttlMinutes*60000;
const expected={...draft,status:'saved'};
const options={ownerId,backgroundProof:true,
 assertAccess:scope=>scope.ownerId===ownerId&&scope.tripId===draft.tripId&&scope.requestId===draft.requestId};
function approved(db,instant){
 return createDatedFixtureSession(db,{scope:{authorized:()=>true},referenceFixtures:true,
  backgroundProof:true,clock:()=>instant});
}
function verify(db){
 // Cross-check session results with a reader that has no preview or evidence callbacks.
 const reader=datedFixtureAccess(db,{...options,clock:()=>expiry+1});
 const before=db.prepare('SELECT total_changes() AS n').get().n;
 const reopened=approved(db,expiry+1);
 db.exec('PRAGMA query_only=ON');
 const {trips}=reopened.list();
 assert.deepEqual(reopened.recover(request.requestId),expected);
 assert.deepEqual(reopened.read(draft.tripId),expected);
 db.exec('PRAGMA query_only=OFF');
 assert.equal(trips.length,1);
 assert.equal(trips[0].id,draft.tripId);
 assert.equal(trips[0].readiness,'conditional');
 assert.deepEqual(reader.read(trips[0].id),expected);
 assert.deepEqual(reader.recover(request.requestId),expected);
 assert.deepEqual(reader.saveFirst(save),expected);
 assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
 assert.equal(db.prepare('SELECT count(*) AS n FROM owned_generation_drafts').get().n,0);
 assert.equal(db.prepare('SELECT count(*) AS n FROM owned_attempts').get().n,1);
 const rows=db.prepare('SELECT body FROM owned_trips').all();
 assert.equal(rows.length,1);
 assert.ok(!rows[0].body.includes(request.authorizationRef));
}
const db=openBackgroundProofDatabase(directory,{testOnly:true,reopen:phase!=='stage'});
try{
 switch(phase){
  case 'stage':{
   assert.throws(()=>createDatedFixtureSession(db,{referenceFixtures:true,scope:{authorized:()=>true}}),
    {code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
   const writer=approved(db,start);
   assert.deepEqual(writer.stage(request.requestId),draft);
   assert.deepEqual(writer.list(),{trips:[]});
   break;
  }
  case 'save':{
   // A new process can read the unchanged staged preview without access to
   // the trusted resolver. Only the later explicit save can call it.
   const reader=datedFixtureAccess(db,{...options,clock:()=>start+1});
   const before=db.prepare('SELECT total_changes() AS n').get().n;
   db.exec('PRAGMA query_only=ON');
   const session=approved(db,start+1);
   assert.deepEqual(reader.recover(request.requestId),draft);
   assert.deepEqual(session.recover(request.requestId),draft);
   assert.equal(db.prepare('SELECT expires_at FROM owned_generation_drafts').get().expires_at,expiry);
   assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
   db.exec('PRAGMA query_only=OFF');
   assert.deepEqual(session.saveFirst(save),expected);
   break;
  }
  case 'verify':
   verify(db);
   break;
  case 'expired':{
   const late=approved(db,expiry);
   assert.throws(()=>late.recover(request.requestId),{code:'DATED_FIXTURE_SAVE_STALE'});
   assert.throws(()=>late.saveFirst(save),{code:'DATED_FIXTURE_SAVE_STALE'});
   assert.throws(()=>late.stage(request.requestId),{code:'DATED_FIXTURE_SAVE_STALE'});
   assert.deepEqual(late.list(),{trips:[]});
   assert.equal(db.prepare('SELECT expires_at FROM owned_generation_drafts').get().expires_at,expiry);
   break;
  }
  default:assert.fail('unexpected phase');
 }
}finally{db.close()}
