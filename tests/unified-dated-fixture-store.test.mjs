import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createUnifiedFixtureDatabase} from '../server/unified-fixture-database.mjs';
import {datedFixtureAccess} from '../server/unified-dated-fixture-store.mjs';
import {inspectDatedDestinationTimeConsistency} from '../server/reference-whole-journey-diagnostics.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-20T12:00:00Z');
const ownerId='fixture-A';
function fixture(t){
 const db=createUnifiedFixtureDatabase();t.after(()=>db.close());
 const {draft,request,save}=structuredClone(example);
 const identity={draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'};
 const ownedAppointments=[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
  date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
  place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}];
 const context={request,identity,ownedAppointments},expires=now+60000;
 db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
  .run(ownerId,request.requestId,now,'synthetic-fingerprint',draft.tripId,draft.revision,expires);
 const body=()=>JSON.stringify({kind:'unified_dated_destination_fixture',version:1,snapshot:draft});
 db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)').run(ownerId,request.requestId,expires,body());
 const edit=change=>{
  change(draft);
  db.prepare('UPDATE owned_generation_drafts SET body=? WHERE owner_id=? AND id=?').run(body(),ownerId,request.requestId);
 };
 let resolutions=0,evidenceChecks=0;
 const access=(options={})=>datedFixtureAccess(db,{ownerId,clock:()=>now,
  assertAccess:scope=>scope.ownerId===ownerId&&scope.requestId===request.requestId&&scope.tripId===draft.tripId,
  readAuthorizedContext:scope=>{
   assert.deepEqual(scope,{ownerId,requestId:request.requestId,tripId:identity.tripId});
   resolutions++;
   return structuredClone(context);
  },
  assertEvidence:({snapshot})=>{
   evidenceChecks++;
   // This fixture has no attested external evidence. The production source
   // decision is not simulated or inferred from any cited model link.
   return snapshot.journey.referencePlan.sources.length===0;
  },...options});
 const state=()=>({attempts:db.prepare('SELECT * FROM owned_attempts').all(),
  drafts:db.prepare('SELECT * FROM owned_generation_drafts').all(),
  trips:db.prepare('SELECT * FROM owned_trips').all()});
 return {db,draft,save,context,expires,edit,access,state,counts:()=>({resolutions,evidenceChecks})};
}
test('atomic first save retains every day, night and appointment; retry and new access do not generate',t=>{
 const f=fixture(t),a=f.access(),expected={...structuredClone(f.draft),status:'saved'};
 assert.deepEqual(a.saveFirst(f.save),expected);
 assert.deepEqual(f.access().read(f.draft.tripId),expected);
 assert.deepEqual(f.access().saveFirst(f.save),expected);
 assert.deepEqual(f.counts(),{resolutions:1,evidenceChecks:1});
 const state=f.state();
 assert.equal(state.attempts.length,1);assert.equal(state.attempts[0].status,'saved');
 assert.equal(state.drafts.length,0);assert.equal(state.trips.length,1);
 assert.ok(!state.trips[0].body.includes('authorizationRef'));
 assert.ok(!state.trips[0].body.includes('synthetic-authorization'));
 const returned=a.read(f.draft.tripId);returned.journey.lodging=[];
 assert.deepEqual(a.read(f.draft.tripId),expected);
});
test('unknown departure and return and a pending date stay unknown after saving',t=>{
 const f=fixture(t);
 f.edit(s=>{
  s.journey.referencePlan.days.pop();s.journey.dayBindings.pop();
  s.journey.pendingTravelDates.push('2026-12-25');
 });
 const trip=f.access().saveFirst(f.save);
 assert.equal(trip.context.origin.value,null);assert.equal(trip.context.returnCity.value,null);
 assert.equal(trip.journey.outbound.segment,null);assert.equal(trip.journey.return.segment,null);
 assert.equal(trip.journey.estimatedTotalCost,null);
 assert.deepEqual(trip.journey.pendingTravelDates,['2026-12-25']);
});
test('owner, scope, stale command and expired preview cannot consume draft',t=>{
 const f=fixture(t),before=f.state();
 assert.throws(()=>f.access({ownerId:'fixture-B'}).saveFirst(f.save),{code:'DATED_FIXTURE_SAVE_STALE'});
 assert.throws(()=>f.access({assertAccess:()=>false}).saveFirst(f.save),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.access().saveFirst({...f.save,resultRevision:2}),{code:'DATED_FIXTURE_SAVE_STALE'});
 assert.throws(()=>f.access({clock:()=>f.expires}).saveFirst(f.save),{code:'DATED_FIXTURE_SAVE_STALE'});
 assert.deepEqual(f.state(),before);
 f.access().saveFirst(f.save);
 assert.equal(f.access({ownerId:'fixture-B'}).read(f.draft.tripId),null);
 assert.throws(()=>f.access({assertAccess:()=>false}).read(f.draft.tripId),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.access({assertAccess:()=>false}).saveFirst(f.save),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.access().saveFirst({...f.save,resultRevision:2}),{code:'DATED_FIXTURE_SAVE_STALE'});
});
test('untrusted evidence and changed protected appointment leave original preview',t=>{
 const f=fixture(t);
 let before=f.state();
 assert.throws(()=>f.access({assertEvidence:()=>false}).saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
 f.context.ownedAppointments[0].start++;
 before=f.state();
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('unresolved protected booking cannot be claimed safe by an evidence callback',t=>{
 const f=fixture(t);
 f.context.request.context.protectedBookingRefs.push('owned-booking');
 f.edit(s=>s.context.protectedBookingRefs.push('owned-booking'));
 const before=f.state();
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('known intercity arrival inside a visit conflicts even with unknown departure and duration',t=>{
 const f=fixture(t);
 f.edit(s=>Object.assign(s.journey.intercity[0],{departAt:null,arriveAt:'2026-12-24T14:00:00+01:00',durationMinutes:null}));
 const result=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.ok(result.issues.some(x=>x.code==='WHOLE_VISIT_TRANSPORT_OVERLAP'));
 const before=f.state();
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('known transport boundary touching a visit or leg is not a conflict',t=>{
 const f=fixture(t);
 f.edit(s=>Object.assign(s.journey.intercity[0],{departAt:null,arriveAt:'2026-12-24T12:00:00+01:00',durationMinutes:null}));
 const {issues,pending}=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.deepEqual(issues,[]);assert.ok(pending.some(x=>x.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
 assert.equal(f.access().saveFirst(f.save).journey.intercity[0].departAt,null);
});
test('invalid time arithmetic and bad destination zone do not pass save',t=>{
 const f=fixture(t);
 f.edit(s=>{s.journey.intercity[0].durationMinutes++;s.journey.stops[1].zone='No/SuchZone'});
 const {issues}=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.ok(issues.some(x=>x.code==='WHOLE_TRANSPORT_TIME_ARITHMETIC'));
 assert.ok(issues.some(x=>x.code==='WHOLE_STOP_CONTEXT_INVALID'));
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
});
test('readback must exactly match, and failure rolls back both write and consumption',t=>{
 const f=fixture(t),before=f.state();
 f.db.exec("CREATE TRIGGER fail_consumption BEFORE DELETE ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
 assert.throws(()=>f.access().saveFirst(f.save),/fixture failure/);
 assert.deepEqual(f.state(),before);
 f.db.exec('DROP TRIGGER fail_consumption');
 f.db.exec("CREATE TRIGGER corrupt_insert AFTER INSERT ON owned_trips BEGIN UPDATE owned_trips SET body='{}' WHERE id=NEW.id; END");
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_RECORD_INVALID'});
 assert.deepEqual(f.state(),before);
 f.db.exec('DROP TRIGGER corrupt_insert');
 assert.equal(f.access().saveFirst(f.save).status,'saved');
});
test('wrong fixture envelope or accidental changed saved content cannot be read as a valid trip',t=>{
 const f=fixture(t),a=f.access();
 a.saveFirst(f.save);
 const record=JSON.parse(f.state().trips[0].body);
 record.snapshot.journey.lodging=[];
 f.db.prepare('UPDATE owned_trips SET body=?').run(JSON.stringify(record));
 assert.throws(()=>a.read(f.draft.tripId),{code:'DATED_FIXTURE_RECORD_INVALID'});
 assert.throws(()=>a.saveFirst(f.save),{code:'DATED_FIXTURE_RECORD_INVALID'});
});
test('rejects attached and non-memory databases before preparing statements',t=>{
 const f=fixture(t);
 f.db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>f.access(),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
 const dir=mkdtempSync(join(tmpdir(),'rihla-dated-test-'));
 const db=new DatabaseSync(join(dir,'fixture.sqlite'));t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 assert.throws(()=>datedFixtureAccess(db,{ownerId}),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
});

test('an update request cannot be consumed by an initial-save command',t=>{
 const f=fixture(t),before=f.state();
 f.context.request.tripId=f.draft.tripId;f.context.request.baseRevision=1;
 assert.throws(()=>f.access().saveFirst(f.save),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
