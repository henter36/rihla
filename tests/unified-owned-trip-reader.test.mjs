import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ownedTripRecordReader} from '../server/owned-trip-record-reader.mjs';
import {readUnifiedTripRecord} from '../server/unified-trip-record.mjs';
const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-13T06:00:00Z');
const envelope=trip=>({schemaVersion:1,kind:'private_unified_trip',trip});
const owner='fixture-A';
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-unified-reader-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:owner,clock:()=>now});
 const db=new DatabaseSync(path);
 t.after(()=>{db.close();store.close();rmSync(dir,{recursive:true,force:true})});
 const legacy={id:'legacy-trip',revision:1,days:[{id:'legacy-day',date:'2027-01-03',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]};
 store.create(legacy);
 const put=record=>db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)')
  .run(record.trip.id,owner,record.trip.revision,JSON.stringify(record));
 return {db,path,store,legacy,put};
}
test('unified envelope accepts both contract shapes and rejects fixture and private fields',()=>{
 for(const trip of [sample.savedFlexible,sample.savedDated]){
  const record=envelope(trip);
  assert.deepEqual(readUnifiedTripRecord(record),record);
 }
 const record=envelope(sample.savedFlexible);
 for(const invalid of [{...record,kind:'private_flexible_fixture'},{...record,schemaVersion:2},
  {...record,authorizationRef:'synthetic-secret'},{...record,trip:{...record.trip,authorizationRef:'synthetic-secret'}}]){
  assert.throws(()=>readUnifiedTripRecord(invalid),{code:'UNIFIED_SAVED_RECORD_INVALID'});
 }
});
test('file-backed owner reader preserves unified and legacy records without exposing a legacy projection',t=>{
 const {store,path,legacy,put}=setup(t),record=envelope(sample.savedFlexible);
 put(record);
 assert.deepEqual(store.list(),[legacy]);
 assert.deepEqual(store.readStoredTripRecord(record.trip.id),record);
 assert.equal(store.listStoredTripRecords().length,2);
 assert.throws(()=>store.get(record.trip.id),{code:'UNIFIED_TRIP_REQUIRES_NATIVE_READER'});
 assert.equal(store.save({...legacy,revision:2},1),true);
 assert.deepEqual(store.exportTravelSnapshot().trips.find(r=>r.trip.id===record.trip.id),record);
 const reopened=openOwnedStore(path,{ownerId:owner,clock:()=>now});
 const other=openOwnedStore(path,{ownerId:'fixture-B',clock:()=>now});
 try{
  assert.deepEqual(reopened.readStoredTripRecord(record.trip.id),record);
  assert.equal(reopened.get(legacy.id).revision,2);
  assert.equal(other.readStoredTripRecord(record.trip.id),null);
  assert.deepEqual(other.listStoredTripRecords(),[]);
 }finally{reopened.close();other.close()}
});
test('public legacy export fails explicitly rather than omitting a unified trip',t=>{
 const {store,put,db}=setup(t);
 put(envelope(sample.savedDated));
 assert.throws(()=>store.generatePrivacyExport({kind:'export',confirm:true}),{code:'UNIFIED_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
 assert.deepEqual(store.listPrivacyRequests(),[]);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_privacy_exports').get().n,0);
});
test('common reader rejects row mismatch and does not reinterpret a fixture as a native record',t=>{
 const {db,put}=setup(t),record=envelope(sample.savedFlexible);
 put(record);
 const reader=ownedTripRecordReader(db,owner);
 db.prepare('UPDATE owned_trips SET revision=2 WHERE id=?').run(record.trip.id);
 assert.throws(()=>reader.read(record.trip.id),{code:'TRIP_RECORD_MISMATCH'});
 db.prepare('UPDATE owned_trips SET revision=1,body=? WHERE id=?').run(JSON.stringify({version:1,kind:'private_flexible_fixture',resultRevision:1,trip:record.trip}),record.trip.id);
 assert.throws(()=>reader.read(record.trip.id));
});
