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
 let now=Date.parse('2026-12-14T12:00:00Z'),allowed=true,facts='ticket:14:00';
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
 const wish={id:'wish1',city:'Madrid',date:'2026-12-23',zone:'Europe/Madrid',earliest:600,latest:960,
  visit:{...structuredClone(days(before)[1].visits[0]),id:'wish-visit',durationMinutes:30,title:'رغبة مدريد'}};
 wish.visit.place.name=wish.visit.title;
 const resolveWish=(owner,id)=>owner==='A'&&id===wish.id?wish:null;
 const open=(ownerId='A')=>dayEditFixture(db,{ownerId,clock,resolveWish,authorize:()=>allowed,protectedContext:()=>facts});
 const input={requestId:randomUUID(),tripId,baseRevision:before.revision,dayId:'d2',
  change:{kind:'delay',visitId:'d2-v1',minutes:30}};
 const model=structuredClone(days(before)[1]);
 model.visits[0].start=630;
 model.visits[0].durationMinutes-=30;
 return {wish,reschedule:()=>{facts="ticket:15:00"},input,model,read,db,open,before,store,save,expire:()=>{now+=60000},deny:()=>{allowed=false}};
}
function acceptOf({requestId,tripId,dayId,baseRevision,previewId}){
 return {requestId,tripId,dayId,baseRevision,previewId,decisionId:randomUUID(),decision:"approve"};
}
test('Madrid + Sevilla: first save, recover preview, apply exact day, reopen and retry once',t=>{
 const {input,model,read,db,open,before,store,save}=setup(t);
 const preview=open().preview(input,model);
 assert.deepEqual(read(),before);
 assert.deepEqual(open().preview(input),preview);
 const decision=acceptOf(preview);
 preview.days[0].visits[0].start=720;
 const receipt=open().decide(decision);
 assert.equal(receipt.revision,2);
 assert.deepEqual(open().decide(decision),receipt);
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
 open().decide(acceptOf(two));
 assert.throws(()=>open().decide(acceptOf(one)),{code:'DAY_EDIT_STALE'});
});
test('expired, unauthorized and cross-owner attempts leave the itinerary untouched',t=>{
 const {open,input,model,deny,expire,read,before}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 assert.throws(()=>open('B').decide(decision),{code:'DAY_EDIT_DENIED'});
 assert.throws(()=>open('B').preview(input,model),{code:'DAY_EDIT_DENIED'});
 expire();
 assert.throws(()=>open().decide(decision),{code:'DAY_EDIT_EXPIRED'});
 deny();
 assert.throws(()=>open().decide(decision),{code:'DAY_EDIT_DENIED'});
 assert.deepEqual(read(),before);
});
test('protect the whole saved snapshot even if revision and request ID stay unchanged',t=>{
 const {open,input,model,read,db}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 db.exec("UPDATE owned_trips SET body=json_set(body,'$.trip.plan.suggestedProgram.referencePlan.days[1].visits[0].protectedActivityId','fixed')");
 const protectedTrip=read();
 assert.throws(()=>open().decide(decision),{code:'DAY_EDIT_STALE'});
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
 assert.throws(()=>open().decide({...decision,auto:true}),{code:'DAY_EDIT_INVALID'});
 assert.throws(()=>open().decide({...decision,previewId:randomUUID()}),{code:'DAY_EDIT_STALE'});
 assert.deepEqual(read(),before);
});
test('receipt failure rolls back the trip, retry succeeds and rechecks permission',t=>{
 const {open,input,model,db,read,before,deny}=setup(t);
 const decision=acceptOf(open().preview(input,model));
 db.exec("CREATE TRIGGER interrupt BEFORE UPDATE ON fixture_day_edits BEGIN SELECT RAISE(ABORT,'offline'); END");
 assert.throws(()=>open().decide(decision),/offline/);
 assert.deepEqual(read(),before);
 db.exec('DROP TRIGGER interrupt');
 open().decide(decision);
 deny();
 assert.throws(()=>open().decide(decision),{code:'DAY_EDIT_DENIED'});
 assert.equal(read().revision,2);
});
test('Madrid: preserve the 14:00 protected visit, its route, and all other days',t=>{
 const {open,input,model,read,before}=setup(t,true);
 const bad=structuredClone(model);
 bad.visits[1].start+=10;
 assert.throws(()=>open().preview(input,bad),{code:'DAY_EDIT_SCOPE'});
 const decision=acceptOf(open().preview(input,model));
 open().decide(decision);
 const trip=read();
 assert.deepEqual(days(trip)[1].visits[1],days(before)[1].visits[1]);
 assert.deepEqual(days(trip)[1].legs,days(before)[1].legs);
 assert.deepEqual(trip.context.protectedBookingRefs,['ticket-2']);
 assert.deepEqual(trip.plan.suggestedDates,before.plan.suggestedDates);
 assert.equal(days(trip)[1].visits[0].durationMinutes,150);
 assert.equal(days(trip)[1].visits[1].start,840);
 assertSchema('UnifiedTripSavedProposed',trip);
});
test('explicit rejection consumes only this preview, not the trip revision',t=>{
 const {open,input,model,read,before}=setup(t);
 const decision={...acceptOf(open().preview(input,model)),decision:'reject'};
 const receipt=open().decide(decision);
 assert.equal(receipt.status,'rejected');
 assert.equal(receipt.revision,1);
 assert.deepEqual(open().decide(decision),receipt);
 assert.throws(()=>open().decide({...decision,decision:'approve'}),{code:'DAY_EDIT_STALE'});
 assert.deepEqual(read(),before);
});
test('same booking ID with a changed time invalidates the previous proposal',t=>{
 const {open,input,model,read,before,reschedule}=setup(t,true);
 const decision=acceptOf(open().preview(input,model));
 reschedule();
 assert.throws(()=>open().decide(decision),{code:'DAY_EDIT_STALE'});
 assert.deepEqual(read(),before);
});
test('model can return a free day at the same lodging but cannot erase a required transfer',t=>{
 const {open,input,read,before}=setup(t);
 const free=day=>({...day,visits:[],legs:[],freeTimeNote:'يوم حر في المبيت نفسه'});
 const change=visitId=>({kind:'remove',visitId});
 assert.throws(()=>open().preview({...input,dayId:'d1',change:change('d1-v1')},free(days(before)[0])),{code:'DAY_EDIT_SCOPE'});
 const request={...input,change:change('d2-v1')};
 const proposed=free(days(before)[1]);
 const preview=open().preview(request,proposed);
 assert.equal(preview.impact.travelMinutesDelta,-120);
 const decision=acceptOf(preview);
 const receipt=open().decide(decision);
 const expected=structuredClone(before);
 expected.revision=2;
 days(expected)[1]=proposed;
 expected.plan.estimatedCost=null;
 expected.plan.unknownCosts.push('تحتاج تكلفة المجموعة إلى تحديث بعد تعديل البرنامج.');
 assert.deepEqual(read(),expected);
 assert.deepEqual(open().decide(decision),receipt);
 assertSchema('UnifiedTripSavedProposed',read());
});
test('cannot remove a protected ticket or omit another scheduled stop',t=>{
 const {open,input,model,read,before}=setup(t,true);
 const free={...model,visits:[],legs:[],freeTimeNote:'يوم حر'};
 const remove=visitId=>open().preview({...input,change:{kind:'remove',visitId}},free);
 assert.throws(()=>remove('d2-ticket'),{code:'DAY_EDIT_PROTECTED'});
 assert.throws(()=>remove('d2-v1'),{code:'DAY_EDIT_SCOPE'});
 assert.deepEqual(read(),before);
});
test('dated records retain their chosen timing and keep the original receipt after a second edit',t=>{
 const {db,open,read,input}=setup(t);
 const datedFile=new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url);
 const trip=JSON.parse(readFileSync(datedFile,'utf8')).savedDated;
 db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE id=?').run(trip.revision,
  JSON.stringify({kind:'private_flexible_fixture',version:1,resultRevision:1,trip}),trip.id);
 const proposed=structuredClone(trip.journey.referencePlan.days[1]);
 function delay(){
  proposed.visits[0].start+=30;
  proposed.visits[0].durationMinutes-=30;
  return acceptOf(open().preview({...input,requestId:randomUUID(),baseRevision:read().revision},proposed));
 }
 const first=delay();
 const receipt=open().decide(first);
 const second=delay();
 assert.throws(()=>open().decide({...second,decisionId:first.decisionId}),{code:'DAY_EDIT_STALE'});
 open().decide(second);
 assert.deepEqual(open().decide(first),receipt);
 assert.equal(receipt.revision,3);
 const expected=structuredClone(trip);
 expected.revision=4;
 expected.journey.referencePlan.days[1]=proposed;
 assert.deepEqual(read(),expected);
});

function wishScenario(t,replace=false){
 const f=setup(t,true);
 const proposed=structuredClone(days(f.before)[1]);
 const visit={...f.wish.visit,start:replace?600:795};
 const leg=proposed.legs[1];
 leg.fromId=visit.id;
 leg.departAt='2026-12-23T13:45:00+01:00';
 leg.durationMinutes=15;
 if(replace){
  proposed.visits[0]=visit;
  proposed.legs[0].toId=visit.id;
 }else{
  proposed.visits.splice(1,0,visit);
  proposed.legs.splice(1,0,{...structuredClone(leg),id:'to-wish',fromId:'d2-v1',toId:visit.id,
   departAt:'2026-12-23T13:00:00+01:00',arriveAt:'2026-12-23T13:15:00+01:00'});
 }
 const change=replace?{kind:'replace',wishId:'wish1',visitId:'d2-v1'}:{kind:'add_wish',wishId:'wish1'};
 return {...f,proposed,request:{...f.input,change}};
}
for(const replace of [false,true]){
 test('Madrid: '+(replace?'replace with':'insert')+' a saved wish and preserve the ticket',t=>{
  const {open,request,proposed,read,before}=wishScenario(t,replace);
  const preview=open().preview(request,proposed);
  assert.deepEqual(read(),before);
  assert.equal(preview.impact.travelMinutesDelta,replace?-45:-30);
  assert.equal(preview.impact.costDeltaMinor,null);
  open().decide(acceptOf(preview));
  const saved=read();
  const expected=structuredClone(days(before));
  expected[1]=proposed;
  assert.deepEqual(days(saved),expected);
  assert.deepEqual(proposed.visits.at(-1),days(before)[1].visits.at(-1));
  assert.equal(saved.plan.estimatedCost,null);
 });
}
test('wish changes before approval invalidate the preview',t=>{
 const {open,request,proposed,read,before,wish}=wishScenario(t);
 const preview=open().preview(request,proposed);
 wish.earliest=800;
 assert.throws(()=>open().decide(acceptOf(preview)),{code:'DAY_EDIT_STALE'});
 assert.deepEqual(read(),before);
});
test('reject a forged wish, route overlap, unrelated leg change and stale opening window',t=>{
 const {open,request,proposed,read,before,wish}=wishScenario(t);
 function reject(mutator,code){
  const copy=structuredClone(proposed);
  mutator(copy);
  assert.throws(()=>open().preview(request,copy),{code});
 }
 reject(d=>{d.visits[1].title='مزور'},'DAY_EDIT_WISH');
 reject(d=>{d.visits[1].start++},'DAY_EDIT_TIME');
 reject(d=>{d.legs.at(-1).note='changed'},'DAY_EDIT_SCOPE');
 reject(d=>{d.legs[1].duration.verification='verified'},'DAY_EDIT_SCOPE');
 wish.earliest=800;
 assert.throws(()=>open().preview(request,proposed),{code:'DAY_EDIT_TIME'});
 assert.deepEqual(read(),before);
});
test('cannot replace a fixed ticket with a saved wish',t=>{
 const {open,request,proposed}=wishScenario(t,true);
 request.change.visitId='d2-ticket';
 assert.throws(()=>open().preview(request,proposed),{code:'DAY_EDIT_PROTECTED'});
});
function stayScenario(t,index=1){
 const f=setup(t,true);
 const group=f.before.plan.suggestedProgram.lodging[index];
 const {id,name,address,identity,location}=group.options[1];
 const place={name,address,identity,location};
 const changed=structuredClone(days(f.before).slice(index*2,index*2+2));
 changed[0].endPlace=place;
 changed[1].startPlace=place;
 if(!index)changed[1].endPlace=place;
 else{
  const last=changed[0].legs.at(-1);
  last.arriveAt='2026-12-24T16:45:00+01:00';
  last.durationMinutes=45;
 }
 const request={...f.input,dayId:changed[0].id,change:{kind:'change_lodging',lodgingGroupId:group.id,optionId:id}};
 return {...f,request,changed,group};
}
for(const index of [0,1]){
 test('lodging across nights and next morning in '+(index?'Sevilla':'Madrid'),t=>{
  const {request,changed,group,open,read,before}=stayScenario(t,index);
  const preview=open().preview(request,changed);
  assert.deepEqual(read(),before);
  assert.equal(preview.lodging.before.id,group.chosenOptionId);
  assert.equal(preview.lodging.after.id,request.change.optionId);
  assert.equal(preview.impact.travelMinutesDelta,index?-15:0);
  assert.equal(preview.bookingExecuted,false);
  open().decide(acceptOf(preview));
  const saved=read();
  const expected=structuredClone(days(before));
  expected.splice(index*2,2,...changed);
  assert.deepEqual(days(saved),expected);
  assert.equal(saved.plan.suggestedProgram.lodging[index].chosenOptionId,request.change.optionId);
  assert.equal(saved.plan.estimatedCost,null);
 });
}
test('Sevilla: reject missing departure morning and unrelated transfer edits',t=>{
 const {request,changed,open,before,read}=stayScenario(t);
 assert.throws(()=>open().preview(request,[changed[0]]),{code:'DAY_EDIT_SCOPE'});
 changed[0].legs[0].note='changed';
 assert.throws(()=>open().preview(request,changed),{code:'DAY_EDIT_SCOPE'});
 assert.deepEqual(read(),before);
});
test('protected lodging cannot be exchanged for an alternative',t=>{
 const {db,open,request,changed,read}=stayScenario(t);
 db.exec("UPDATE owned_trips SET body=json_set(body,'$.trip.plan.suggestedProgram.lodging[1].options[0].protectedBookingId','ticket-1')");
 const before=read();
 assert.throws(()=>open().preview(request,changed),{code:'DAY_EDIT_PROTECTED'});
 assert.deepEqual(read(),before);
});
test('reject a timestamp that disguises the Madrid local time',t=>{
 const {open,request,proposed}=wishScenario(t);
 proposed.legs[1].departAt='2026-12-23T12:00:00+00:00';
 assert.throws(()=>open().preview(request,proposed),{code:'DAY_EDIT_TIME'});
});
