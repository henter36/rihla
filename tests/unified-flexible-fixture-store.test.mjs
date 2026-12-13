import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {flexibleFixtureAccess} from '../server/unified-flexible-fixture-store.mjs';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const now=Date.parse('2026-12-13T05:00:00Z');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE owned_trips(id TEXT PRIMARY KEY NOT NULL,owner_id TEXT NOT NULL,revision INTEGER NOT NULL,
 body TEXT NOT NULL,UNIQUE(owner_id,id));
 CREATE TABLE owned_attempts(owner_id TEXT NOT NULL,id TEXT NOT NULL,created_at INTEGER NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('started','draft_ready','blocked','saved')),PRIMARY KEY(owner_id,id));`);
 initializeGenerationJobMetadata(db);
 const unknown={value:null,source:'unknown'};
 const request={requestId:id(1),draftId:null,tripId:null,baseRevision:null,intent:'plan',
  context:{destination:{value:'Fixture',source:'typed'},origin:unknown,returnCity:unknown,party:unknown,
   timingSource:'unknown',preferences:{pace:null,noCar:null,budget:null},selectedPlaceRefs:['p1'],
   protectedBookingRefs:['b1'],fixedAppointmentRefs:[],messages:[]},
  timing:{startDate:null,endDate:null,window:null,durationDays:null,season:null}};
 const outcome={kind:'flexible',requestId:id(1),draftId:id(2),tripId:null,revision:3,readiness:'conditional',
  sources:[],uncertainties:[],bookingExecuted:false,plan:{suggestedDurationDays:null,stops:[],experiences:[],
   suggestedPeriod:null,estimatedCost:null,unknownCosts:['lodging'],constraints:[]}};
 const save={requestId:id(1),draftId:id(2),resultRevision:3,tripId:null,baseRevision:null};
 const expires=now+60000;
 db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
  .run('A',id(1),now,'synthetic-fingerprint',id(3),3,expires);
 db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)')
  .run('A',id(1),expires,JSON.stringify({kind:'unified_flexible_fixture',version:1,request,outcome}));
 const access=(ownerId,at=now)=>flexibleFixtureAccess(db,{ownerId,clock:()=>at});
 const state=()=>({attempt:db.prepare('SELECT status,result_revision FROM owned_attempts').get(),
  drafts:db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,
  trips:db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n});
 return {db,access,state,save,request,expires};
}
test('atomic first save consumes the draft and exact retry reads the same trip',t=>{
 const {access,state,save,request}=fixture(t);
 const a=access('A'),trip=a.saveFirst(save);
 assert.equal(trip.id,id(3));
 assert.equal(trip.revision,1);
 assert.deepEqual(trip.context,request.context);
 assert.deepEqual(a.read(trip.id),trip);
 assert.deepEqual(a.saveFirst(save),trip);
 assert.equal(state().attempt.status,'saved');
 assert.equal(state().drafts,0);
 assert.equal(state().trips,1);
 assert.throws(()=>a.saveFirst({...save,resultRevision:2}),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
});
test('another owner cannot read or consume an existing draft or saved trip',t=>{
 const {access,state,save}=fixture(t);
 const b=access('B'),before=state();
 assert.throws(()=>b.saveFirst(save),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
 assert.deepEqual(state(),before);
 access('A').saveFirst(save);
 assert.equal(b.read(id(3)),null);
 assert.throws(()=>b.saveFirst(save),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
});
test('expired and stale revisions leave the original attempt untouched',t=>{
 const {access,state,save,expires}=fixture(t),before=state();
 assert.throws(()=>access('A',expires).saveFirst(save),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
 assert.throws(()=>access('A').saveFirst({...save,resultRevision:2}),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
 assert.deepEqual(state(),before);
});
test('failure consuming the draft rolls back both trip insertion and attempt update',t=>{
 const {db,access,state,save}=fixture(t),before=state();
 db.exec("CREATE TRIGGER fail_consumption BEFORE DELETE ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'fixture failure'); END");
 assert.throws(()=>access('A').saveFirst(save),/fixture failure/);
 assert.deepEqual(state(),before);
 db.exec('DROP TRIGGER fail_consumption');
 assert.equal(access('A').saveFirst(save).id,id(3));
});
test('non-isolated databases are rejected even if attached only in memory',t=>{
 const {db,access}=fixture(t);
 db.exec("ATTACH DATABASE ':memory:' AS other");
 assert.throws(()=>access('A'),{code:'UNIFIED_FIXTURE_MEMORY_REQUIRED'});
});
