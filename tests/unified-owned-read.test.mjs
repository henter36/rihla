import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openSessions} from '../server/account-sessions.mjs';
import {openFixtureDeletionRunner,fixtureOwnerIds} from '../server/privacy-delete-runner.mjs';
import {PRIVACY_GRACE_MS} from '../server/privacy-requests.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {prepareFirstFlexibleTrip} from '../server/unified-flexible-save-candidate.mjs';
import {assertSchema} from './contract-response-check.mjs';

const example=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
function setup(t,clock=Date.now){
 const path='file:unified-'+randomUUID()+'?mode=memory&cache=shared';
 const db=new DatabaseSync(path);
 t.after(()=>db.close());
 assert.equal(db.prepare('PRAGMA database_list').get().file,'');
 const store=openOwnedStore(path,{ownerId:'A',clock});
 t.after(()=>store.close());
 const {request,draftReady,save}=example('unified-v28-suggested-trip');
 const flexible=prepareFirstFlexibleTrip({request,outcome:draftReady.outcome,save,tripId:draftReady.tripId});
 const dated=example('unified-trip-lifecycle').savedDated;
 dated.id='00000000-0000-4000-8000-000000000099';
 function seed(trip,owner='A'){
  const body=JSON.stringify({schemaVersion:1,kind:'private_unified_trip',trip});
  db.prepare('INSERT INTO owned_trips(owner_id,id,revision,body) VALUES(?,?,?,?)').run(owner,trip.id,trip.revision,body);
  db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,result_trip_id) VALUES(?,?,1,'saved',?)").run(owner,trip.requestId,trip.id);
 }
 return {path,store,flexible,dated,seed,mutate:sql=>db.exec(sql),owners:()=>fixtureOwnerIds(db)};
}

test('internal list is minimal and details retain suggested dates and edited dated revision',t=>{
 const {store,seed,flexible,dated}=setup(t);
 seed(flexible);
 seed(dated);
 const list=store.listUnifiedTrips();
 assertSchema('UnifiedTripFixtureListProposed',list);
 assert.deepEqual(list.trips.map(x=>x.id),[dated.id,flexible.id]);
 assert.deepEqual(list.trips[1].suggestedDates,flexible.plan.suggestedDates);
 assert.equal(Object.hasOwn(list.trips[0],'suggestedDates'),false);
 for(const trip of [flexible,dated]){
  const detail=store.readUnifiedTrip(trip.id);
  assert.deepEqual(detail,trip);
  detail.context.destination.value='changed';
  assert.deepEqual(store.readUnifiedTrip(trip.id),trip);
 }
 assert.deepEqual(store.list(),[]);
 assert.throws(()=>store.listConfirmedPlaces(dated.id),{code:'UNIFIED_TRIP_REQUIRES_NATIVE_READER'});
});

test('foreign trips are indistinguishable from missing trips',t=>{
 const {store,seed,dated,flexible}=setup(t);
 seed(dated,'B');
 assert.deepEqual(store.listUnifiedTrips(),{trips:[]});
 assert.equal(store.readUnifiedTrip(dated.id),null);
 assert.equal(store.readUnifiedTrip(flexible.id),null);
});

for(const [name,sql] of [
 ['foreign attempt',"UPDATE owned_attempts SET owner_id='B'"],
 ['unsaved attempt',"UPDATE owned_attempts SET status='draft_ready'"],
 ['different result',"UPDATE owned_attempts SET result_trip_id='other'"],
 ['different request',"UPDATE owned_attempts SET id='other'"],
 ['missing attempt','DELETE FROM owned_attempts'],
 ['stale body','UPDATE owned_trips SET revision=revision+1']
]){
 test('internal list flags and detail rejects '+name,t=>{
  const {mutate,store,seed,flexible}=setup(t);
  seed(flexible);
  mutate(sql);
  const error={code:'UNIFIED_SAVED_BINDING_INVALID'};
  assert.throws(()=>store.previewUnifiedPrivacyTrips(),error);
  assert.deepEqual(store.listUnifiedTrips(),{trips:[],incomplete:true});
  assert.throws(()=>store.readUnifiedTrip(flexible.id),error);
 });
}

test('reading does not enable legacy export or leave a false completion receipt',t=>{
 const {store,seed,flexible}=setup(t);
 seed(flexible);
 assert.deepEqual(store.readUnifiedTrip(flexible.id),flexible);
 assert.throws(()=>store.generatePrivacyExport({kind:'export',confirm:true}),{code:'UNIFIED_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
 assert.deepEqual(store.listPrivacyRequests(),[]);
 assert.deepEqual(store.readUnifiedTrip(flexible.id),flexible);
});

test('private preview keeps selected inputs separate from suggestions without provider payloads',t=>{
 const {store,seed,flexible,dated}=setup(t);
 flexible.context.messages.push({text:'أفضّل يومًا هادئًا'});
 seed(flexible);
 seed(dated,'B');
 const [preview,...extras]=store.previewUnifiedPrivacyTrips();
 assert.deepEqual(extras,[]);
 assert.deepEqual(preview.context,flexible.context);
 assert.deepEqual(preview.timing,flexible.timing);
 assert.equal(preview.schedule.suggestedDates.startDate,flexible.plan.suggestedDates.startDate);
 assert.equal(preview.schedule.suggestedProgram.days.length,4);
 assert.equal(preview.schedule.suggestedProgram.lodging.length,flexible.plan.suggestedProgram.lodging.length);
 assert.doesNotMatch(JSON.stringify(preview),/"(sources|price|quote|note|summary|title|address|options|reason|requestId|draftId|alternatives|cost|authorizationRef)":/);
 assert.deepEqual(store.listPrivacyRequests(),[]);
});

test('dated preview preserves timing and stop IDs but excludes supplier copy',t=>{
 const {store,seed,dated}=setup(t);
 dated.journey.referencePlan.days[0].visits[0].title='supplier-private';
 dated.journey.lodging[0].options[0].name='supplier-private';
 seed(dated);
 const [preview]=store.previewUnifiedPrivacyTrips();
 assert.deepEqual(preview.timing,dated.timing);
 assert.deepEqual(preview.schedule.stops.map(s=>s.id),['madrid','sevilla']);
 assert.equal(preview.schedule.days[0].visits[0].start,dated.journey.referencePlan.days[0].visits[0].start);
 assert.doesNotMatch(JSON.stringify(preview),/supplier-private|suggestedDates/);
});

test('fixture erasure respects cancellation, deadline, owner isolation and stale connections',t=>{
 let now=Date.UTC(2026,11,15);
 const clock=()=>now;
 const {path,store,seed,dated,flexible,owners}=setup(t,clock);
 const sessions=openSessions(path,{clock});
 const other=openOwnedStore(path,{ownerId:'B',clock});
 t.after(()=>{other.close();sessions.close()});
 sessions.provision('A');
 sessions.provision('B');
 seed(flexible);
 seed(dated,'B');
 const dir=mkdtempSync(join(tmpdir(),'rihla-erasure-'));
 const journalPath=join(dir,'journal.sqlite');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const runner=openFixtureDeletionRunner(path,{clock,key:randomBytes(32),journalPath,createJournal:true});
 t.after(()=>runner.close());
 const request={kind:'delete',confirm:true};
 const cancelled=other.receivePrivacyRequest(request);
 other.cancelPrivacyRequest(cancelled.id,{confirm:true});
 const receipt=store.receivePrivacyRequest(request);
 now+=PRIVACY_GRACE_MS-1;
 const token=sessions.issue('A').token;
 assert.deepEqual(runner.run(),{completed:0,failed:0});
 assert.deepEqual(store.readUnifiedTrip(flexible.id),flexible);
 assert.equal(sessions.resolve(token).id,'A');
 now++;
 assert.throws(()=>store.cancelPrivacyRequest(receipt.id,{confirm:true}),{code:'PRIVACY_REQUEST_NOT_CANCELLABLE'});
 assert.deepEqual(runner.run(),{completed:1,failed:0});
 assert.deepEqual(owners(),['B']);
 assert.equal(sessions.resolve(token),null);
 assert.equal(store.readUnifiedTrip(flexible.id),null);
 assert.deepEqual(store.previewUnifiedPrivacyTrips(),[]);
 assert.throws(()=>seed(flexible),/PRIVACY_ACCOUNT_NOT_LIVE/);
 assert.deepEqual(runner.run(),{completed:0,failed:0});
 assert.deepEqual(other.readUnifiedTrip(dated.id),dated);
 assert.equal(other.listPrivacyRequests()[0].status,'cancelled');
});

test('older flexible records do not acquire synthetic dates during preview',t=>{
 const {store,seed,flexible}=setup(t);
 delete flexible.plan.suggestedProgram;
 delete flexible.plan.suggestedDates;
 seed(flexible);
 const [preview]=store.previewUnifiedPrivacyTrips();
 assert.equal(preview.schedule.suggestedProgram,null);
 assert.equal(preview.schedule.suggestedDates,null);
 assert.deepEqual(preview.timing,flexible.timing);
});

test('conditional daily preview does not invent a whole journey when origin is unknown',t=>{
 const {store,seed,flexible}=setup(t);
 flexible.context.origin={value:null,source:'unknown'};
 flexible.plan.suggestedProgram=flexible.plan.suggestedProgram.referencePlan;
 seed(flexible);
 const [preview]=store.previewUnifiedPrivacyTrips();
 assert.deepEqual(Object.keys(preview.schedule.suggestedProgram),['days']);
 assert.equal(preview.schedule.suggestedProgram.days.length,4);
});

function seedMiddleRow(seed,dated,owner='A'){
 const middle={...dated,id:randomUUID(),requestId:randomUUID()};
 seed(middle,owner);
 return middle.id;
}
for(const [label,change] of [
 ['truncated JSON',"body='{'"],
 ['unknown envelope',"body='{}'"],
 ['unsupported version',"body=json_set(body,'$.schemaVersion',99)"],
 ['invalid saved content',"body=json_remove(body,'$.trip.context')"],
 ['stale revision','revision=revision+1']
]){
 test('one unreadable row keeps both healthy summaries in order: '+label,t=>{
  const {store,seed,dated,flexible,mutate}=setup(t);
  seed(flexible);
  const id=seedMiddleRow(seed,dated);
  seed(dated);
  const healthy=store.listUnifiedTrips().trips.filter(x=>x.id!==id);
  assert.deepEqual(healthy.map(x=>x.id),[dated.id,flexible.id]);
  mutate("UPDATE owned_trips SET "+change+" WHERE rowid=2");
  assert.deepEqual(store.listUnifiedTrips(),{trips:healthy,incomplete:true});
  assert.deepEqual(store.readUnifiedTrip(dated.id),dated);
  assert.deepEqual(store.readUnifiedTrip(flexible.id),flexible);
  assert.throws(()=>store.readUnifiedTrip(id),{code:/^UNIFIED_SAVED_(RECORD|BINDING)_INVALID$/});
  assert.throws(()=>store.previewUnifiedPrivacyTrips(),{code:/^UNIFIED_SAVED_(RECORD|BINDING)_INVALID$/});
  assert.deepEqual(store.listUnifiedTrips(),{trips:healthy,incomplete:true});
 });
}

test('corruption under another owner changes neither visibility nor completeness',t=>{
 const {store,seed,dated,flexible,mutate}=setup(t);
 seed(flexible);
 const id=seedMiddleRow(seed,dated,'B');
 const before=store.listUnifiedTrips();
 mutate("UPDATE owned_trips SET body='{' WHERE owner_id='B'");
 assert.deepEqual(store.listUnifiedTrips(),before);
 assert.equal(store.readUnifiedTrip(id),null);
 assert.equal(store.previewUnifiedPrivacyTrips().length,1);
});

test('database failures remain errors instead of reporting an empty list',t=>{
 const {store,mutate}=setup(t);
 mutate('DROP TABLE owned_attempts');
 assert.throws(()=>store.listUnifiedTrips(),{code:'ERR_SQLITE_ERROR'});
});

test('a repaired binding restores completeness without rewriting either trip',t=>{
 const {store,seed,dated,flexible,mutate}=setup(t);
 seed(flexible);
 seed(dated);
 const complete=store.listUnifiedTrips();
 mutate("UPDATE owned_attempts SET status='blocked' WHERE rowid=1");
 assert.deepEqual(store.listUnifiedTrips(),{trips:[complete.trips[0]],incomplete:true});
 assert.throws(()=>store.previewUnifiedPrivacyTrips(),{code:'UNIFIED_SAVED_BINDING_INVALID'});
 mutate("UPDATE owned_attempts SET status='saved' WHERE rowid=1");
 assert.deepEqual(store.listUnifiedTrips(),complete);
 assert.deepEqual(store.readUnifiedTrip(flexible.id),flexible);
 assert.equal(store.previewUnifiedPrivacyTrips().length,2);
});

test('separate legacy and reference formats do not flag a missing unified trip',t=>{
 const {store,seed,dated,mutate}=setup(t);
 seed(dated);
 const complete=store.listUnifiedTrips();
 mutate(`INSERT INTO owned_trips(id,owner_id,revision,body) VALUES
 ('legacy','A',1,'{"kind":"private_trip"}'),
 ('older','A',1,'{"days":[]}'),
 ('reference','A',1,'{"kind":"private_reference_trip"}')`);
 assert.deepEqual(store.listUnifiedTrips(),complete);
 assert.equal(store.readUnifiedTrip('legacy'),null);
 assert.equal(store.readUnifiedTrip('reference'),null);
});
