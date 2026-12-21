import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createUnifiedFixtureDatabase} from '../server/unified-fixture-database.mjs';
import {createDatedFixtureSession} from '../server/unified-dated-fixture-context.mjs';

const {draft,save}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const unknown='00000000-0000-4000-8000-000000000099';
const clock=()=>Date.parse('2026-12-20T12:00:00Z');
function fixture(t){
 const db=createUnifiedFixtureDatabase();t.after(()=>db.close());
 let live=true;
 const options={scope:{authorized:()=>live},referenceFixtures:true,clock};
 const open=(override={})=>createDatedFixtureSession(db,{...options,...override});
 const state=()=>({attempts:db.prepare('SELECT * FROM owned_attempts').all(),
  drafts:db.prepare('SELECT * FROM owned_generation_drafts').all(),
  trips:db.prepare('SELECT * FROM owned_trips').all()});
 return {db,open,state,revoke:()=>{live=false}};
}
test('approved public scenario saves and reopens without any other attempt or changed appointment',t=>{
 const f=fixture(t),session=f.open();
 const preview=session.stage(save.requestId);
 assert.deepEqual(preview,draft);
 preview.journey.referencePlan.days.length=0;
 const expected={...draft,status:'saved'};
 assert.deepEqual(session.saveFirst(save),expected);
 const reopened=f.open();
 assert.deepEqual(reopened.read(draft.tripId),expected);
 const list=reopened.list().trips;
 assert.equal(list.length,1);
 assert.equal(list[0].id,draft.tripId);
 assert.deepEqual(list[0].destination,draft.context.destination);
 assert.deepEqual(reopened.saveFirst(save),expected);
 const state=f.state();
 assert.equal(state.attempts.length,1);
 assert.equal(state.attempts[0].status,'saved');
 assert.equal(state.trips.length,1);
 assert.equal(state.drafts.length,0);
 assert.ok(!state.trips[0].body.includes('synthetic-authorization'));
 assert.equal(expected.context.origin.value,null);
 assert.equal(expected.journey.outbound.segment,null);
 assert.equal(expected.journey.return.segment,null);
 assert.equal(expected.journey.estimatedTotalCost,null);
});
test('session opt-in and current authorization protect even empty reads and unknown IDs',t=>{
 const f=fixture(t),session=f.open();
 assert.throws(()=>f.open({referenceFixtures:false}),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.open({scope:{authorized:()=>1}}),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.stage(unknown),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.equal(session.read(unknown),null);
 assert.deepEqual(session.list(),{trips:[]});
 assert.equal(f.state().attempts.length,0);
 session.stage(save.requestId);
 const before=f.state();
 f.revoke();
 assert.throws(()=>session.stage(unknown),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.read(unknown),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.list(),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.saveFirst(save),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>f.open(),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
test('a changed stored preview cannot replace the independent public scenario',t=>{
 const f=fixture(t),session=f.open();
 session.stage(save.requestId);
 const row=f.db.prepare('SELECT body FROM owned_generation_drafts').get();
 const envelope=JSON.parse(row.body);
 envelope.snapshot.journey.referencePlan.days.pop();
 f.db.prepare('UPDATE owned_generation_drafts SET body=?').run(JSON.stringify(envelope));
 const before=f.state();
 assert.throws(()=>session.saveFirst(save),{code:'DATED_FIXTURE_RECORD_INVALID'});
 assert.deepEqual(f.state(),before);
});
test('revocation also protects a saved trip and its list without changing the stored receipt',t=>{
 const f=fixture(t),session=f.open();
 session.stage(save.requestId);
 session.saveFirst(save);
 const before=f.state();
 f.revoke();
 assert.throws(()=>session.read(draft.tripId),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.list(),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.throws(()=>session.saveFirst(save),{code:'DATED_FIXTURE_SCOPE_REQUIRED'});
 assert.deepEqual(f.state(),before);
});
