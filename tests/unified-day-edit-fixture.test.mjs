import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {dayEditFixture} from '../server/unified-day-edit-fixture.mjs';
import {flexibleFixtureAccess} from '../server/unified-flexible-fixture-store.mjs';
import {readUnifiedSavedFixture} from '../server/unified-saved-fixture-reader.mjs';
import {assertSchema} from './contract-response-check.mjs';

const file=new URL('../contracts/examples/proposed/unified-v28-suggested-trip.json',import.meta.url);
const days=trip=>trip.plan.suggestedProgram.referencePlan.days;
function setup(t,withTicket=false){
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 let now=Date.parse('2026-12-14T12:00:00Z'),allowed=true;
 const {request,draftReady,save}=JSON.parse(readFileSync(file,'utf8'));
 const {outcome,tripId}=draftReady;
 if(withTicket){
  request.context.protectedBookingRefs.push('ticket-2');
  const day=days(outcome)[1];
  const visit=day.visits[0];
  visit.durationMinutes=180;
  const ticket={...structuredClone(visit),id:'d2-ticket',protectedActivityId:'ticket-2',
   kind:'protected',title:'موعد ثابت تجريبي',start:840,durationMinutes:120};
  ticket.place.name=ticket.title;
  ticket.duration.basis='traveler';
  day.visits.push(ticket);
  const leg=day.legs[1];
  day.legs.splice(1,0,{...structuredClone(leg),id:'to-ticket',toId:ticket.id,
   departAt:'2026-12-23T13:00:00+01:00',arriveAt:'2026-12-23T14:00:00+01:00'});
  leg.fromId=ticket.id;
 }
 db.exec(`CREATE TABLE owned_trips(id TEXT PRIMARY KEY,owner_id TEXT,revision INTEGER,body TEXT);
 CREATE TABLE owned_attempts(owner_id TEXT,id TEXT,created_at INTEGER,status TEXT,input_fingerprint TEXT,
 result_trip_id TEXT,result_revision INTEGER,result_expires_at INTEGER,PRIMARY KEY(owner_id,id));
 CREATE TABLE owned_generation_drafts(owner_id TEXT,id TEXT,expires_at INTEGER,body TEXT,PRIMARY KEY(owner_id,id));`);
 db.prepare("INSERT INTO owned_attempts VALUES('A',?,?,'draft_ready','fixture',?,?,?)")
  .run(request.requestId,now,tripId,outcome.revision,now+60000);
 db.prepare("INSERT INTO owned_generation_drafts VALUES('A',?,?,?)")
  .run(request.requestId,now+60000,JSON.stringify({kind:'unified_flexible_fixture',version:1,request,outcome}));
 const clock=()=>now;
 const store=flexibleFixtureAccess(db,{ownerId:'A',clock});
 const before=store.saveFirst(save);
 const read=()=>readUnifiedSavedFixture(db.prepare("SELECT * FROM owned_trips WHERE owner_id='A' AND id=?").get(tripId)).trip;
 const open=(ownerId='A')=>dayEditFixture(db,{ownerId,clock,authorize:()=>allowed});
 const input={requestId:randomUUID(),tripId,baseRevision:before.revision,dayId:'d2',
  change:{kind:'delay',visitId:'d2-v1',minutes:30}};
 const model=structuredClone(days(before)[1]);
 model.visits[0].start=630;
 model.visits[0].durationMinutes-=30;
 return {input,model,read,db,open,before,store,save,expire:()=>{now+=60000},deny:()=>{allowed=false}};
}
function acceptOf({requestId,tripId,dayId,baseRevision,previewId}){
 return {requestId,tripId,dayId,baseRevision,previewId,accept:true};
}
test('Madrid + Sevilla: first save, recover preview, apply exact day, reopen and retry once',t=>{
 const {input,model,read,db,open,before,store,save}=setup(t);
 const preview=open().preview(input,model);
 assert.deepEqual(read(),before);
 assert.deepEqual(open().preview(input),preview);
 const decision=acceptOf(preview);
 preview.days[0].visits[0].start=720;
 const receipt=open().accept(decision);
 assert.equal(receipt.revision,2);
 assert.deepEqual(open().accept(decision),receipt);
 const expected=structuredClone(before);
 expected.revision=2;
 days(expected)[1]=model;
 assert.deepEqual(read(),expected);
 assert.deepEqual(store.read(input.tripId),expected);
 assert.deepEqual(store.saveFirst(save),expected);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM owned_trips').get().n,1);
 assertSchema('UnifiedTripSavedProposed',read());
});
test('competing previews cannot overwrite a newer revision',t=>{
 const {open,input,model}=setup(t);
 const one=open().preview(input,model);
 const two=open().preview({...input,requestId:randomUUID()},model);
 open().accept(acceptOf(two));
 assert.throws(()=>open().accept(acceptOf(one)),{code:'DAY_EDIT_STALE'});
});
test('expired, unauthorized and cross-owner attempts leave the itinerary untouched',t=>{
 const {open,input,model,deny,expire,read,before}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 assert.throws(()=>open('B').accept(decision),{code:'DAY_EDIT_DENIED'});
 assert.throws(()=>open('B').preview(input,model),{code:'DAY_EDIT_DENIED'});
 expire();
 assert.throws(()=>open().accept(decision),{code:'DAY_EDIT_EXPIRED'});
 deny();
 assert.throws(()=>open().accept(decision),{code:'DAY_EDIT_DENIED'});
 assert.deepEqual(read(),before);
});
test('protect the whole saved snapshot even if revision and request ID stay unchanged',t=>{
 const {open,input,model,read,db}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 db.exec("UPDATE owned_trips SET body=json_set(body,'$.trip.plan.suggestedProgram.referencePlan.days[1].visits[0].protectedActivityId','fixed')");
 const protectedTrip=read();
 assert.throws(()=>open().accept(decision),{code:'DAY_EDIT_STALE'});
 assert.throws(()=>open().preview({...input,requestId:randomUUID()},model),{code:'DAY_EDIT_PROTECTED'});
 assert.deepEqual(read(),protectedTrip);
});
test('refuse rewritten evidence, transport, dates, overrun and automatic approval',t=>{
 const {open,input,model,read,before}=setup(t);
 for(const mutate of [
  d=>{d.visits[0].availability='confirmed'},
  d=>{d.legs[0].mode='walk'},
  d=>{d.date='2026-12-26'},
  d=>{d.visits[0].durationMinutes++},
  d=>{d.visits[0].price=0},
 ]){
  const bad=structuredClone(model);
  mutate(bad);
  assert.throws(()=>open().preview(input,bad),/DAY_EDIT_/);
 }
 const decision=acceptOf(open().preview(input,model));
 assert.throws(()=>open().preview({...input,dayId:'d3'},model),{code:'DAY_EDIT_STALE'});
 assert.throws(()=>open().accept({...decision,auto:true}),{code:'DAY_EDIT_INVALID'});
 assert.throws(()=>open().accept({...decision,previewId:randomUUID()}),{code:'DAY_EDIT_STALE'});
 assert.deepEqual(read(),before);
});
test('receipt failure rolls back the trip, retry succeeds and rechecks permission',t=>{
 const {open,input,model,db,read,before,deny}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 db.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON fixture_day_edits BEGIN SELECT RAISE(ABORT,'offline'); END");
 assert.throws(()=>open().accept(decision),/offline/);
 assert.deepEqual(read(),before);
 db.exec('DROP TRIGGER interrupt');
 open().accept(decision);
 deny();
 assert.throws(()=>open().accept(decision),{code:'DAY_EDIT_DENIED'});
 assert.equal(read().revision,2);
});
test('Madrid: preserve the 14:00 protected visit, its route, and all other days',t=>{
 const {open,input,model,read,before}=setup(t,true);
 const bad=structuredClone(model);
 bad.visits[1].start+=10;
 assert.throws(()=>open().preview(input,bad),{code:'DAY_EDIT_SCOPE'});
 const decision=acceptOf(open().preview(input,model));
 open().accept(decision);
 const trip=read();
 assert.deepEqual(days(trip)[1].visits[1],days(before)[1].visits[1]);
 assert.deepEqual(days(trip)[1].legs,days(before)[1].legs);
 assert.deepEqual(trip.context.protectedBookingRefs,['ticket-2']);
 assert.deepEqual(trip.plan.suggestedDates,before.plan.suggestedDates);
 assert.equal(days(trip)[1].visits[0].durationMinutes,150);
 assert.equal(days(trip)[1].visits[1].start,840);
 assertSchema('UnifiedTripSavedProposed',trip);
});
