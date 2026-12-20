import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createUnifiedFixtureDatabase} from '../server/unified-fixture-database.mjs';
import {datedFixtureAccess} from '../server/unified-dated-fixture-store.mjs';
import {GENERATION_LIMITS} from '../server/itinerary-planner.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const {save,draft}=example;
const expected={...draft,status:'saved'};
const invalid={code:'DATED_FIXTURE_INVALID'};
function setup(t){
 const db=createUnifiedFixtureDatabase();
 t.after(()=>db.close());
 const ownerId='owner_A';
 const context={ownerId,request:structuredClone(example.request),snapshot:structuredClone(draft),
  identity:{draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'},
  ownedAppointments:[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
   date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
   place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}]};
 let time=100;
 function readCheckedPreview(owner,id){
  assert.equal(owner,ownerId);
  assert.equal(id,save.requestId);
  return context;
 }
 const access=datedFixtureAccess(db,{ownerId,clock:()=>time,readCheckedPreview});
 return {db,context,access,expire(){time+=GENERATION_LIMITS.ttlMinutes*60000}};
}
test('exact conditional round trip and replay from another handle without a preview or another generation',t=>{
 const {access,db,expire}=setup(t);
 const copy=access.stage(save.requestId);
 copy.journey.lodging=[];
 assert.deepEqual(access.save(save),expected);
 expire();
 const reopened=datedFixtureAccess(db,{ownerId:'owner_A'});
 assert.deepEqual(reopened.read(draft.tripId),expected);
 assert.deepEqual(reopened.save(save),expected);
 assert.throws(()=>reopened.save({...save,resultRevision:2}),invalid);
 assert.equal(db.prepare('SELECT count(*) AS n FROM owned_trips').get().n,1);
 assert.equal(db.prepare('SELECT body FROM owned_trips').get().body.includes(example.request.authorizationRef),false);
});
test('owner isolation at each step',t=>{
 const {access,db,context}=setup(t);
 const other=datedFixtureAccess(db,{ownerId:'owner_B',readCheckedPreview:()=>context});
 assert.throws(()=>other.stage(save.requestId),invalid);
 access.stage(save.requestId);
 assert.throws(()=>other.save(save),invalid);
 access.save(save);
 assert.equal(other.read(draft.tripId),null);
 assert.throws(()=>other.save(save),invalid);
});
test('expired draft cannot be renewed or committed',t=>{
 const {access,expire}=setup(t);
 access.stage(save.requestId);
 expire();
 assert.throws(()=>access.stage(save.requestId),invalid);
 assert.throws(()=>access.save(save),invalid);
 assert.equal(access.read(draft.tripId),null);
});
test('independent approval, schema, protected visit and first save identity are required',t=>{
 const {access,context,db}=setup(t);
 assert.throws(()=>datedFixtureAccess(db,{ownerId:'owner_A'}).stage(save.requestId),invalid);
 context.snapshot.extra=true;
 assert.throws(()=>access.stage(save.requestId),invalid);
 delete context.snapshot.extra;
 access.stage(save.requestId);
 assert.throws(()=>access.save({...save,draftId:draft.tripId}),invalid);
 assert.throws(()=>access.save({...save,tripId:draft.tripId,baseRevision:1}),invalid);
 context.ownedAppointments[0].start++;
 assert.throws(()=>access.save(save),invalid);
 assert.equal(access.read(draft.tripId),null);
});
test('changed draft and changed saved body are rejected even with identical IDs',t=>{
 const {access,db}=setup(t);
 access.stage(save.requestId);
 db.exec("UPDATE owned_generation_drafts SET body=json_set(body,'$.journey.lodging[0].options[0].id','changed')");
 assert.throws(()=>access.save(save),invalid);
 db.prepare('UPDATE owned_generation_drafts SET body=?').run(JSON.stringify(draft));
 access.save(save);
 db.exec("UPDATE owned_trips SET body=json_set(body,'$.journey.lodging[0].options[0].id','changed')");
 assert.throws(()=>access.read(draft.tripId),invalid);
 assert.throws(()=>access.save(save),invalid);
});
test('late write corruption rolls back receipt, draft deletion and trip together',t=>{
 const {access,db}=setup(t);
 access.stage(save.requestId);
 db.exec("CREATE TRIGGER corrupt AFTER DELETE ON owned_generation_drafts BEGIN UPDATE owned_trips SET body=json_remove(body,'$.journey.lodging[0]'); END");
 assert.throws(()=>access.save(save),invalid);
 assert.equal(access.read(draft.tripId),null);
 db.exec('DROP TRIGGER corrupt');
 assert.deepEqual(access.save(save),expected);
});
