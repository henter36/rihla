import {GENERATION_LIMITS} from '../server/itinerary-planner.mjs';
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
function fixture(t,stage=true){
 const db=createUnifiedFixtureDatabase();t.after(()=>db.close());
 const {draft,request,save}=structuredClone(example);
 const identity={draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'};
 const ownedAppointments=[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
  date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
  place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}];
 const context={request,identity,ownedAppointments,ownerId,snapshot:draft};
 const expires=now+GENERATION_LIMITS.ttlMinutes*60000;
 const edit=change=>change(draft);
 let resolutions=0,evidenceChecks=0;
 const access=(options={})=>datedFixtureAccess(db,{ownerId,clock:()=>now,
  assertAccess:scope=>scope.ownerId===ownerId&&scope.requestId===request.requestId&&scope.tripId===draft.tripId,
  readCheckedPreview:(owner,id)=>{
   assert.deepEqual([owner,id],[ownerId,request.requestId]);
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
 if(stage){access().stage(save.requestId)}
 return {db,draft,save,context,expires,edit,access,state,counts:()=>({resolutions,evidenceChecks})};
}
test('atomic first save retains every day, night and appointment; retry and new access do not generate',t=>{
 const f=fixture(t),a=f.access(),expected={...structuredClone(f.draft),status:'saved'};
 assert.deepEqual(a.saveFirst(f.save),expected);
 assert.deepEqual(f.access().read(f.draft.tripId),expected);
 assert.deepEqual(f.access().saveFirst(f.save),expected);
 assert.deepEqual(f.counts(),{resolutions:2,evidenceChecks:2});
 const state=f.state();
 assert.equal(state.attempts.length,1);assert.equal(state.attempts[0].status,'saved');
 assert.equal(state.drafts.length,0);assert.equal(state.trips.length,1);
 assert.ok(!state.trips[0].body.includes('authorizationRef'));
 assert.ok(!state.trips[0].body.includes('synthetic-authorization'));
 const returned=a.read(f.draft.tripId);returned.journey.lodging=[];
 assert.deepEqual(a.read(f.draft.tripId),expected);
});
test('unknown departure and return and a pending date stay unknown after saving',t=>{
 const f=fixture(t,false);
 f.edit(s=>{
  s.journey.referencePlan.days.pop();s.journey.dayBindings.pop();
  s.journey.pendingTravelDates.push('2026-12-25');
 });
 f.access().stage(f.save.requestId);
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
 const f=fixture(t,false);
 f.context.request.context.protectedBookingRefs.push('owned-booking');
 f.edit(s=>s.context.protectedBookingRefs.push('owned-booking'));
 const before=f.state();
 assert.throws(()=>f.access().stage(f.save.requestId),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('known intercity arrival inside a visit conflicts even with unknown departure and duration',t=>{
 const f=fixture(t,false);
 f.edit(s=>Object.assign(s.journey.intercity[0],{departAt:null,arriveAt:'2026-12-24T14:00:00+01:00',durationMinutes:null}));
 const result=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.ok(result.issues.some(x=>x.code==='WHOLE_VISIT_TRANSPORT_OVERLAP'));
 const before=f.state();
 assert.throws(()=>f.access().stage(f.save.requestId),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('known transport boundary touching a visit or leg is not a conflict',t=>{
 const f=fixture(t,false);
 f.edit(s=>Object.assign(s.journey.intercity[0],{departAt:null,arriveAt:'2026-12-24T12:00:00+01:00',durationMinutes:null}));
 const {issues,pending}=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.deepEqual(issues,[]);assert.ok(pending.some(x=>x.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
 f.access().stage(f.save.requestId);
 assert.equal(f.access().saveFirst(f.save).journey.intercity[0].departAt,null);
});
test('invalid time arithmetic and bad destination zone do not pass save',t=>{
 const f=fixture(t,false);
 f.edit(s=>{s.journey.intercity[0].durationMinutes++;s.journey.stops[1].zone='No/SuchZone'});
 const {issues}=inspectDatedDestinationTimeConsistency(f.draft.journey);
 assert.ok(issues.some(x=>x.code==='WHOLE_TRANSPORT_TIME_ARITHMETIC'));
 assert.ok(issues.some(x=>x.code==='WHOLE_STOP_CONTEXT_INVALID'));
 assert.throws(()=>f.access().stage(f.save.requestId),{code:'DATED_FIXTURE_REVIEW_REQUIRED'});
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

const invalid={code:'DATED_FIXTURE_RECORD_INVALID'};
const stale={code:'DATED_FIXTURE_SAVE_STALE'};
const review={code:'DATED_FIXTURE_REVIEW_REQUIRED'};
test('saved trip and exact retry need only current access, no generation or evidence resolver',t=>{
 const f=fixture(t,false),a=f.access();
 const copy=a.stage(f.save.requestId);
 copy.journey.lodging=[];
 const expected={...f.draft,status:'saved'};
 assert.deepEqual(a.saveFirst(f.save),expected);
 const reopened=f.access({readCheckedPreview:undefined,assertEvidence:undefined,clock:()=>f.expires});
 assert.deepEqual(reopened.read(f.draft.tripId),expected);
 assert.deepEqual(reopened.saveFirst(f.save),expected);
 assert.equal(f.state().trips.length,1);
});
test('owner isolation at stage and missing approval fail closed',t=>{
 const f=fixture(t,false);
 assert.throws(()=>f.access({readCheckedPreview:()=>({...f.context,ownerId:'other'})}).stage(f.save.requestId),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.access({readCheckedPreview:undefined}).stage(f.save.requestId),review);
 f.draft.extra=true;
 assert.throws(()=>f.access().stage(f.save.requestId),invalid);
 assert.equal(f.state().attempts.length,0);
});
test('expired draft cannot be renewed or saved even if both expiration columns change',t=>{
 const f=fixture(t),a=f.access({clock:()=>f.expires});
 assert.throws(()=>a.stage(f.save.requestId),stale);
 f.db.exec('UPDATE owned_attempts SET result_expires_at=result_expires_at+1; UPDATE owned_generation_drafts SET expires_at=expires_at+1');
 assert.throws(()=>a.saveFirst(f.save),stale);
 assert.equal(a.read(f.draft.tripId),null);
});
test('first save requires the exact command and a still approved preview',t=>{
 const f=fixture(t),a=f.access();
 assert.throws(()=>a.saveFirst({...f.save,draftId:f.draft.tripId}),stale);
 assert.throws(()=>a.saveFirst({...f.save,tripId:f.draft.tripId,baseRevision:1}),stale);
 f.edit(s=>s.journey.intercity[0].departAt=null);
 f.edit(s=>s.journey.intercity[0].durationMinutes=null);
 assert.throws(()=>a.saveFirst(f.save),invalid);
 assert.equal(a.read(f.draft.tripId),null);
});
test('binding to the staged content survives matching edits to both copies and detects receipt corruption',t=>{
 const f=fixture(t),a=f.access(),original=f.state().drafts[0].body;
 const record=JSON.parse(original),segment=f.draft.journey.intercity[0];
 const old=structuredClone(segment);
 Object.assign(segment,{departAt:null,durationMinutes:null});
 record.snapshot=f.draft;
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(JSON.stringify(record));
 assert.throws(()=>a.saveFirst(f.save),invalid);
 Object.assign(segment,old);
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(original);
 a.saveFirst(f.save);
 f.db.exec('UPDATE owned_attempts SET created_at=created_at+1');
 assert.throws(()=>a.read(f.draft.tripId),invalid);
 assert.throws(()=>a.saveFirst(f.save),invalid);
});
test('late write corruption rolls back receipt, draft deletion and trip together',t=>{
 const f=fixture(t),before=f.state();
 f.db.exec("CREATE TRIGGER corrupt AFTER DELETE ON owned_generation_drafts BEGIN UPDATE owned_trips SET body=json_remove(body,'$.snapshot.journey.lodging[0]'); END");
 assert.throws(()=>f.access().saveFirst(f.save),invalid);
 assert.deepEqual(f.state(),before);
 f.db.exec('DROP TRIGGER corrupt');
 assert.deepEqual(f.access().saveFirst(f.save),{...f.draft,status:'saved'});
});
test('expiry during evidence review rolls back and asynchronous decisions cannot grant access',t=>{
 const f=fixture(t),before=f.state();
 let time=now;
 const a=f.access({clock:()=>time,assertEvidence:()=>{time=f.expires;return true}});
 assert.throws(()=>a.saveFirst(f.save),stale);
 assert.throws(()=>f.access({assertEvidence:()=>Promise.resolve(true)}).saveFirst(f.save),review);
 assert.throws(()=>f.access({assertAccess:()=>Promise.resolve(true)}).saveFirst(f.save),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.deepEqual(f.state(),before);
});

test('list to details after a fresh access preserves the trip without disclosing private fields or regenerating',t=>{
 const f=fixture(t),a=f.access();
 assert.deepEqual(a.list(),{trips:[]});
 const saved=a.saveFirst(f.save);
 a.saveFirst(f.save);
 const before=f.state(),counts=f.counts();
 const reopened=f.access({readCheckedPreview:undefined,assertEvidence:undefined,clock:()=>f.expires});
 const {trips}=reopened.list();
 assert.deepEqual(trips,[{id:saved.tripId,revision:saved.revision,kind:'dated_destination',
  destination:saved.context.destination,timing:saved.timing,readiness:'conditional'}]);
 const [card]=trips;
 card.destination.value='changed';
 card.timing.startDate=null;
 assert.deepEqual(reopened.read(card.id),saved);
 assert.deepEqual(reopened.list().trips[0].destination,saved.context.destination);
 assert.deepEqual(f.counts(),counts);
 assert.deepEqual(f.state(),before);
});

test('list scopes the query to the owner and never includes a different fixture kind',t=>{
 const f=fixture(t);
 f.access().saveFirst(f.save);
 const insert=f.db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 insert.run('another-kind',ownerId,1,JSON.stringify({kind:'other_fixture'}));
 insert.run('unrelated','fixture-B',1,'broken');
 assert.deepEqual(f.access().list().trips.map(card=>card.id),[f.draft.tripId]);
 assert.deepEqual(f.access({ownerId:'fixture-C'}).list(),{trips:[]});
});

test('listing and opening recheck access independently even on the same handle',t=>{
 const f=fixture(t);
 f.access().saveFirst(f.save);
 let allowed=true;
 const a=f.access({assertAccess:()=>allowed});
 const [card]=a.list().trips;
 allowed=false;
 const denied={code:'DATED_FIXTURE_SCOPE_REQUIRED'};
 assert.throws(()=>a.read(card.id),denied);
 assert.throws(()=>a.list(),denied);
 assert.throws(()=>f.access({assertAccess:()=>Promise.resolve(true)}).list(),denied);
});

test('invalid trip contents or missing receipt cannot surface a summary',t=>{
 const f=fixture(t),a=f.access();
 a.saveFirst(f.save);
 const before=f.state().trips[0].body;
 f.db.exec("UPDATE owned_trips SET body=json_set(body,'$.snapshot.context.destination.value','other')");
 assert.throws(()=>a.list(),invalid);
 f.db.prepare('UPDATE owned_trips SET body=?').run(before);
 f.db.exec("UPDATE owned_trips SET body=json_set(body,'$.kind','wrong')");
 assert.throws(()=>a.list(),invalid);
 f.db.prepare('UPDATE owned_trips SET body=?').run(before);
 f.db.exec("UPDATE owned_attempts SET input_fingerprint='changed'");
 assert.throws(()=>a.list(),invalid);
});

test('a database attached after access creation cannot be used for listing',t=>{
 const f=fixture(t),a=f.access();
 f.db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>a.list(),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
});

test('recovery before and after save is read-only even with no preview or evidence resolver',t=>{
 const f=fixture(t),a=f.access(),before=f.state(),counts=f.counts();
 const reopened=f.access({readCheckedPreview:undefined,assertEvidence:undefined});
 f.db.exec('PRAGMA query_only=ON');
 const preview=reopened.recover(f.save.requestId);
 assert.deepEqual(preview,f.draft);
 preview.journey.lodging=[];
 assert.deepEqual(reopened.recover(f.save.requestId),f.draft);
 assert.deepEqual(f.state(),before);
 assert.deepEqual(f.counts(),counts);
 f.db.exec('PRAGMA query_only=OFF');
 const trip=a.saveFirst(f.save),savedState=f.state(),savedCounts=f.counts();
 // The saved receipt, unlike the staged preview, has no expiry.
 f.db.exec('PRAGMA query_only=ON');
 const later=f.access({readCheckedPreview:undefined,assertEvidence:undefined,clock:()=>f.expires});
 assert.deepEqual(later.recover(f.save.requestId),trip);
 assert.deepEqual(later.read(trip.tripId),trip);
 assert.deepEqual(f.state(),savedState);
 assert.deepEqual(f.counts(),savedCounts);
});

test('unknown and other-owner recovery do not resolve a preview or create an attempt',t=>{
 const f=fixture(t,false),before=f.state();
 const a=f.access({readCheckedPreview:()=>{assert.fail('unexpected resolver')}});
 assert.equal(a.recover(f.save.requestId),null);
 assert.deepEqual(f.state(),before);
 f.access().stage(f.save.requestId);
 const staged=f.state();
 assert.equal(f.access({ownerId:'fixture-B',assertAccess:()=>true}).recover(f.save.requestId),null);
 assert.deepEqual(f.state(),staged);
 assert.throws(()=>a.recover('not-a-request'),invalid);
 assert.equal(f.counts().resolutions,1);
});

test('recovery rechecks owner access every time and does not accept a promised decision',t=>{
 const f=fixture(t);
 let allowed=true;
 const a=f.access({assertAccess:()=>allowed}),denied={code:'DATED_FIXTURE_SCOPE_REQUIRED'};
 assert.deepEqual(a.recover(f.save.requestId),f.draft);
 allowed=false;
 assert.throws(()=>a.recover(f.save.requestId),denied);
 assert.throws(()=>f.access({assertAccess:()=>Promise.resolve(true)}).recover(f.save.requestId),denied);
 f.access().saveFirst(f.save);
 assert.throws(()=>a.recover(f.save.requestId),denied);
});

test('expired, future-dated or extended staging rows cannot be recovered or renewed',t=>{
 const f=fixture(t),before=f.state();
 assert.throws(()=>f.access({clock:()=>f.expires}).recover(f.save.requestId),stale);
 assert.throws(()=>f.access({clock:()=>now-1}).recover(f.save.requestId),stale);
 assert.deepEqual(f.state(),before);
 f.db.exec('UPDATE owned_attempts SET result_expires_at=result_expires_at+1; UPDATE owned_generation_drafts SET expires_at=expires_at+1');
 const extended=f.state();
 assert.throws(()=>f.access().recover(f.save.requestId),stale);
 assert.deepEqual(f.state(),extended);
});

test('recover rejects missing or altered preview body and inconsistent receipt',t=>{
 const f=fixture(t),a=f.access(),body=f.state().drafts[0].body;
 f.db.exec("UPDATE owned_generation_drafts SET body=json_set(body,'$.snapshot.context.destination.value','other')");
 assert.throws(()=>a.recover(f.save.requestId),invalid);
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(body);
 f.db.exec("UPDATE owned_attempts SET result_revision=2");
 assert.throws(()=>a.recover(f.save.requestId),invalid);
 f.db.exec('UPDATE owned_attempts SET result_revision=1; DELETE FROM owned_generation_drafts');
 assert.throws(()=>a.recover(f.save.requestId),stale);
});

test('recovery cannot substitute another valid saved receipt for the requested identity',t=>{
 const f=fixture(t),a=f.access({assertAccess:()=>true});
 a.saveFirst(f.save);
 const alias='00000000-0000-4000-8000-000000000099';
 f.db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id) VALUES(?,?,?,'saved',?,?)")
  .run(ownerId,alias,now,'different-receipt',f.draft.tripId);
 const before=f.state();
 assert.throws(()=>a.recover(alias),invalid);
 assert.deepEqual(a.recover(f.save.requestId),a.read(f.draft.tripId));
 assert.deepEqual(f.state(),before);
});

test('staged recovery cannot be made into a saved response by changing only receipt status',t=>{
 const f=fixture(t),a=f.access();
 f.db.exec("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL");
 const before=f.state();
 assert.throws(()=>a.recover(f.save.requestId),invalid);
 assert.deepEqual(f.state(),before);
});

test('recovery fails closed if the database is attached after access creation',t=>{
 const f=fixture(t),a=f.access();
 f.db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>a.recover(f.save.requestId),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
});

test('recovered conditional preview does not approve a changed protected appointment',t=>{
 const f=fixture(t),a=f.access(),before=f.state(),counts=f.counts();
 f.context.ownedAppointments[0].start++;
 assert.deepEqual(a.recover(f.save.requestId),f.draft);
 assert.deepEqual(f.counts(),counts);
 assert.throws(()=>a.saveFirst(f.save),review);
 assert.deepEqual(f.state(),before);
});
