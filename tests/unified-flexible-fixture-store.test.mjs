import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {assertSchema} from './contract-response-check.mjs';
import {flexibleFixtureAccess} from '../server/unified-flexible-fixture-store.mjs';
import {initializeGenerationJobMetadata} from '../server/generation-job-store.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const now=Date.parse('2026-12-13T05:00:00Z');
function fixture(t,fixedAppointmentRefs=[]){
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
   protectedBookingRefs:['b1'],fixedAppointmentRefs,messages:[]},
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
 assertSchema('UnifiedTripSavedProposed',trip);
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

function conversionFixture(t,includeBooking=true,options={}){
 const read=Object.hasOwn(options,'read')?options.read:(owner,tripId,category,key)=>{
  assert.deepEqual([owner,tripId,category,key],['A',id(3),'booking','b1']);
  return {id:key,kind:'travel'};
 };
 const f=fixture(t,options.fixed),a=flexibleFixtureAccess(f.db,{ownerId:'A',clock:()=>now,readProtectedVisit:read});
 const current=a.saveFirst(f.save);
 const s=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
 const conversion={requestId:id(4),draftId:current.draftId,tripId:current.id,
  baseRevision:current.revision,startDate:s.conversion.startDate,endDate:s.conversion.endDate};
 const preview={...s.preview,requestId:conversion.requestId,previewId:id(5),draftId:current.draftId,
  tripId:current.id,baseRevision:current.revision,protectedBookingRefs:current.context.protectedBookingRefs};
 if(includeBooking){Object.assign(preview.journey.travelSegments[0],{origin:'traveler',bookingStatus:'traveler_reported',protectedBookingId:'b1'})}
 options.prepare?.(preview.journey);
 const approve={requestId:id(6),tripId:current.id,previewId:preview.previewId,
  baseRevision:current.revision,decision:'approve'};
 const reject={...approve,requestId:id(7),decision:'reject'};
 f.db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,input_fingerprint,result_trip_id,result_revision,result_expires_at) VALUES(?,?,?,'draft_ready',?,?,?,?)")
  .run('A',conversion.requestId,now,'synthetic-conversion',current.id,current.revision,f.expires);
 f.db.prepare('INSERT INTO owned_generation_drafts(owner_id,id,expires_at,body) VALUES(?,?,?,?)')
  .run('A',conversion.requestId,f.expires,JSON.stringify({version:1,kind:'unified_conversion_fixture',baseSnapshot:current,conversion,preview}));
 const ledger=()=>f.db.prepare('SELECT id,status,result_revision FROM owned_attempts ORDER BY id').all();
 const drafts=()=>f.db.prepare('SELECT id,body FROM owned_generation_drafts ORDER BY id').all();
 const state=()=>({ledger:ledger(),drafts:drafts(),trip:a.read(current.id)});
 return {...f,a,current,conversion,preview,approve,reject,state};
}
test('conversion approval updates the same trip and exact retry does not increment revision',t=>{
 const {a,current,conversion,preview,approve,state,save}=conversionFixture(t);
 const result=a.decideConversion(conversion.requestId,approve);
 assert.equal(result.status,'approved');
 assert.equal(result.trip.id,current.id);
 assert.equal(result.trip.revision,current.revision+1);
 assert.deepEqual(result.trip.context,current.context);
 assert.deepEqual(result.trip.journey,preview.journey);
 assert.deepEqual(a.read(current.id),result.trip);
 assertSchema('UnifiedTripSavedProposed',result.trip);
 const after=state();
 assert.equal(after.drafts.length,0);
 assert.deepEqual(a.decideConversion(conversion.requestId,approve),result);
 assert.deepEqual(state(),after);
 assert.throws(()=>a.saveFirst(save),{code:'UNIFIED_FIXTURE_SAVE_STALE'});
});
test('rejection consumes the preview but leaves the original unchanged, including on retry',t=>{
 const {a,current,conversion,reject,approve,state}=conversionFixture(t);
 const result=a.decideConversion(conversion.requestId,reject);
 assert.deepEqual(result,{status:'rejected',trip:current});
 const after=state();
 assert.equal(after.drafts.length,0);
 assert.deepEqual(a.decideConversion(conversion.requestId,reject),result);
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.deepEqual(state(),after);
});
test('wrong owner, expired preview, wrong decision ID and stale revision cannot change the record',t=>{
 const {a,access,conversion,approve,expires,state,save}=conversionFixture(t),before=state();
 assert.throws(()=>access('B').decideConversion(conversion.requestId,approve),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.throws(()=>access('A',expires).decideConversion(conversion.requestId,approve),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.throws(()=>a.decideConversion(conversion.requestId,{...approve,requestId:save.requestId}),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.throws(()=>a.decideConversion(conversion.requestId,{...approve,baseRevision:2}),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.deepEqual(state(),before);
});
test('failed consumption rolls back conversion update and decision receipt',t=>{
 const {db,a,conversion,approve,state}=conversionFixture(t),before=state();
 db.exec("CREATE TRIGGER fail_conversion BEFORE DELETE ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'conversion fixture failure'); END");
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),/conversion fixture failure/);
 assert.deepEqual(state(),before);
 db.exec('DROP TRIGGER fail_conversion');
 assert.equal(a.decideConversion(conversion.requestId,approve).status,'approved');
});
test('a replay with a changed decision is rejected without a second update',t=>{
 const {a,conversion,approve,state}=conversionFixture(t);
 a.decideConversion(conversion.requestId,approve);
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,{...approve,decision:'reject'}),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.deepEqual(state(),before);
});

test('keeping the booking reference alone cannot justify dropping it from the journey',t=>{
 const {a,conversion,approve,state}=conversionFixture(t,false);
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(state(),before);
});

test('a missing creation receipt prevents conversion without consuming the preview',t=>{
 const {db,a,conversion,approve,state,save}=conversionFixture(t);
 db.prepare('DELETE FROM owned_attempts WHERE id=?').run(save.requestId);
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_FIXTURE_CONVERSION_STALE'});
 assert.deepEqual(state(),before);
});

function protectedConversion(t,change,asTicket=false){
 const ref=asTicket?'b1':'fixed1';
 const fact={id:ref,kind:'visit',date:'2026-12-22',zone:'Europe/Madrid',start:840,durationMinutes:120,
  title:'زيارة مدريد الأولى — اصطناعية',place:'زيارة مدريد الأولى — اصطناعية'};
 const read=(owner,tripId,category,key)=>{
  if(!asTicket&&category==='booking'){
   assert.deepEqual([owner,tripId,key],['A',id(3),'b1']);
   return {id:key,kind:'travel'};
  }
  assert.deepEqual([owner,tripId,category,key],['A',id(3),asTicket?'booking':'appointment',ref]);
  return fact;
 };
 return conversionFixture(t,!asTicket,{fixed:asTicket?[]:[ref],read,prepare:journey=>{
  const [first,next]=journey.referencePlan.days;
  const visit=first.visits[0];
  Object.assign(visit,{kind:'protected',protectedActivityId:ref});
  change?.({visit,first,next,segment:journey.travelSegments[0],fact});
 }});
}

for(const [label,change] of [
 ['swapped service and appointment',({visit,segment})=>{segment.protectedBookingId='fixed1';visit.protectedActivityId='b1'}],
 ['moved time',({visit})=>{visit.start+=15}],
 ['different place',({visit})=>{visit.place.name='Elsewhere'}],
 ['changed zone',({first})=>{first.zone='Europe/London'}],
 ['repeated appointment',({next})=>Object.assign(next.visits[0],{kind:'protected',protectedActivityId:'fixed1'})],
 ['withdrawn reference',({fact})=>{fact.id='withdrawn'}],
]){
 test('conversion retains preview and original on '+label,t=>{
  const {a,conversion,approve,state}=protectedConversion(t,change);
  const before=state();
  assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
  assert.deepEqual(state(),before);
 });
}
for(const ticket of [false,true]){
 test('conversion matches an owned '+(ticket?'ticket':'appointment')+' without reclassification',t=>{
  const {a,conversion,approve}=protectedConversion(t,null,ticket);
  assert.equal(a.decideConversion(conversion.requestId,approve).status,'approved');
 });
}

test('conversion consults current owner facts inside approval and still permits rejection',t=>{
 let original;
 const {a,access,conversion,approve,reject,state}=protectedConversion(t,({fact})=>{original=fact});
 const before=state();
 assert.throws(()=>access('A').decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 original.durationMinutes=90;
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(state(),before);
 assert.deepEqual(a.decideConversion(conversion.requestId,reject),{status:'rejected',trip:before.trip});
});

test('ticket cannot be reclassified as a travel service to evade its protected visit',t=>{
 const {a,conversion,approve,state}=protectedConversion(t,({visit,segment})=>{
  Object.assign(visit,{kind:'place',protectedActivityId:null});
  Object.assign(segment,{origin:'traveler',bookingStatus:'traveler_reported',protectedBookingId:'b1'});
 },true);
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(state(),before);
});
test('a travel booking cannot be represented as a protected visit',t=>{
 const {a,conversion,approve,state}=protectedConversion(t,({fact})=>{fact.kind='travel'},true);
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(state(),before);
});
test('service claims alone cannot classify an unresolved booking',t=>{
 for(const read of [undefined,()=>({id:'b1'}),()=>({id:'b1',kind:'lodging'})]){
  const {a,conversion,approve,state}=conversionFixture(t,true,{read});
  const before=state();
  assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
  assert.deepEqual(state(),before);
 }
});
test('an independently classified lodging booking can cover several nights',t=>{
 const {a,conversion,approve}=conversionFixture(t,false,{
  read:()=>({id:'b1',kind:'lodging'}),
  prepare:journey=>{
   const group=journey.lodging[0];
   assert.ok(group.nights.length>1);
   const chosen=group.options.find(option=>option.id===group.chosenOptionId);
   Object.assign(chosen,{origin:'traveler',bookingStatus:'traveler_reported',protectedBookingId:'b1'});
  }
 });
 assert.equal(a.decideConversion(conversion.requestId,approve).status,'approved');
});

test('conversion keeps original and preview when another visit overlaps a protected appointment',t=>{
 const {a,conversion,approve,reject,state}=protectedConversion(t,({first,visit})=>{
  first.visits.push({...structuredClone(visit),id:'overlapping-visit',kind:'place',
   protectedActivityId:null,start:visit.start+15});
 });
 const before=state();
 assert.throws(()=>a.decideConversion(conversion.requestId,approve),{code:'UNIFIED_CONVERSION_REVIEW_REQUIRED'});
 assert.deepEqual(state(),before);
 assert.deepEqual(a.decideConversion(conversion.requestId,reject),{status:'rejected',trip:before.trip});
});

test('conversion keeps a non-overlapping protected visit and known-duration transfer with unknown times',t=>{
 const {a,conversion,approve,preview}=protectedConversion(t,({first})=>{
  Object.assign(first.legs[0],{departAt:null,arriveAt:null});
 });
 const result=a.decideConversion(conversion.requestId,approve);
 assert.equal(result.status,'approved');
 assert.deepEqual(result.trip.journey,preview.journey);
 assertSchema('UnifiedTripSavedProposed',result.trip);
});
