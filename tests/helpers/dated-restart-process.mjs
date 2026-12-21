// Executed in fresh Node processes. The only input data is the public example.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {openBackgroundProofDatabase} from '../../server/unified-fixture-database.mjs';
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
 return datedFixtureAccess(db,{...options,clock:()=>instant,
  readCheckedPreview:(owner,id)=>{
   assert.equal(owner,ownerId);
   assert.equal(id,request.requestId);
   return {ownerId,request,snapshot:draft,
    identity:{draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'},
    ownedAppointments:[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
     date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
     place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}]};
  },
  assertEvidence:({snapshot})=>snapshot.journey.referencePlan.sources.length===0});
}
function verify(db){
 // No preview or evidence callbacks are available after the second exit.
 const reader=datedFixtureAccess(db,{...options,clock:()=>expiry+1});
 const before=db.prepare('SELECT total_changes() AS n').get().n;
 const {trips}=reader.list();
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
   assert.deepEqual(reader.recover(request.requestId),draft);
   assert.equal(db.prepare('SELECT expires_at FROM owned_generation_drafts').get().expires_at,expiry);
   assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
   db.exec('PRAGMA query_only=OFF');
   assert.deepEqual(approved(db,start+1).saveFirst(save),expected);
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
