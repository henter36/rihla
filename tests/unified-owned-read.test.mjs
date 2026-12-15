import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {prepareFirstFlexibleTrip} from '../server/unified-flexible-save-candidate.mjs';
import {assertSchema} from './contract-response-check.mjs';

const example=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
function setup(t){
 // Seed only the in-memory connection during the test, without introducing
 // a native writer or an injectable database handle into the store API.
 const original=DatabaseSync.prototype.prepare;
 let db;
 const hook=t.mock.method(DatabaseSync.prototype,'prepare',function(sql){
  db=this;
  return original.call(this,sql);
 });
 const store=openOwnedStore(':memory:',{ownerId:'A'});
 hook.mock.restore();
 t.after(()=>store.close());
 if(!(db instanceof DatabaseSync)){throw new Error('Expected an in-memory store connection')}
 assert.equal(db.prepare('PRAGMA database_list').get().file,'');
 const {request,draftReady,save}=example('unified-v28-suggested-trip');
 const flexible=prepareFirstFlexibleTrip({request,outcome:draftReady.outcome,save,tripId:draftReady.tripId});
 const dated=example('unified-trip-lifecycle').savedDated;
 dated.id='00000000-0000-4000-8000-000000000099';
 function seed(trip,owner='A'){
  const body=JSON.stringify({schemaVersion:1,kind:'private_unified_trip',trip});
  db.prepare('INSERT INTO owned_trips(owner_id,id,revision,body) VALUES(?,?,?,?)').run(owner,trip.id,trip.revision,body);
  db.prepare("INSERT INTO owned_attempts(owner_id,id,created_at,status,result_trip_id) VALUES(?,?,1,'saved',?)").run(owner,trip.requestId,trip.id);
 }
 return {store,flexible,dated,seed,mutate:sql=>db.exec(sql)};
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
 test('internal list and detail reject '+name,t=>{
  const {mutate,store,seed,flexible}=setup(t);
  seed(flexible);
  mutate(sql);
  const error={code:'UNIFIED_SAVED_BINDING_INVALID'};
  assert.throws(()=>store.listUnifiedTrips(),error);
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
