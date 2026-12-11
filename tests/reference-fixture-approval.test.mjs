import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationJobAccess} from '../server/generation-job-store.mjs';
import {ownedTripRecordReader} from '../server/owned-trip-record-reader.mjs';
import {referenceFixtureApprovalAccess} from '../server/reference-fixture-approval.mjs';

const id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z');
const fact={basis:'model_estimate',verification:'unchecked',sourceIds:[],checkedAt:null};
const place={name:'Fixture station',address:null,identity:fact,location:fact};
const visit={id:'v1',title:'Fixed visit',place,kind:'protected',protectedActivityId:'owned-1',start:600,durationMinutes:60,
 duration:fact,dateEvidence:fact,hours:fact,openingStart:null,openingEnd:null,summary:null,price:null,
 priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null,readiness:'conditional'};
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,startPlace:place,
 endPlace:{...place,name:'Second city hotel'},visits:[visit],legs:[
 {id:'l1',fromId:'d1:start',toId:'v1',mode:'rail',departAt:'2027-01-02T09:00:00+01:00',arriveAt:'2027-01-02T09:45:00+01:00',durationMinutes:45,duration:fact,note:null},
 {id:'l2',fromId:'v1',toId:'d1:end',mode:'walk',departAt:'2027-01-02T11:00:00+01:00',arriveAt:'2027-01-02T11:30:00+01:00',durationMinutes:30,duration:fact,note:null}
 ],preliminaryOptions:[],freeTimeNote:null};
const referencePlan={version:1,strategy:'reference_model',days:[day],sources:[],readiness:'conditional',issues:[]};
const ownedAppointments=[{id:'owned-1',date:day.date,zone:day.zone,title:visit.title,place:place.name,start:600,durationMinutes:60}];

function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-native-approval-')),path=join(dir,'db.sqlite');
 const base=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();base.close();rmSync(dir,{recursive:true,force:true})});
 let at=now;const expiresAt=at+1800000,clock=()=>at;
 const generation=generationJobAccess(db,'owner_A',{clock,referenceFixtures:true});
 generation.claimGenerationJob(id,'fixture request');
 const ready=generation.completeReferenceGenerationFixture(id,{tripId,revision:1,expiresAt,draft:{referencePlan}});
 const access=ownerId=>referenceFixtureApprovalAccess(db,{ownerId,clock,referenceFixtures:true});
 const options={approval:{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true},
  expectedFingerprint:ready.snapshotFingerprint,ownedAppointments};
 return {db,path,base,access,generation,options,expire:()=>{at=expiresAt}};
}
test('atomic fixture approval persists exact native trip, consumes draft and survives reopen',t=>{
 const {access,generation,options,path,db}=setup(t),a=access('owner_A'),b=access('owner_B');
 assert.throws(()=>referenceFixtureApprovalAccess(db,{ownerId:'owner_A'}),{code:'REFERENCE_FIXTURE_ACCESS_REQUIRED'});
 assert.throws(()=>b.approve(id,options),{code:'REFERENCE_APPROVAL_STALE'});
 assert.equal(b.get(tripId),null);
 assert.deepEqual(a.approve(id,options),{status:'fixture_itinerary_saved',tripId,revision:2,bookingExecuted:false,availabilityConfirmed:false});
 assert.equal(generation.readGenerationJob(id).savedTripId,tripId);
 assert.equal(generation.readReferenceGenerationFixture(id),null);
 assert.throws(()=>a.approve(id,options),{code:'REFERENCE_APPROVAL_STALE'});
 const reopened=new DatabaseSync(path);
 try{
  const saved=referenceFixtureApprovalAccess(reopened,{ownerId:'owner_A',referenceFixtures:true}).get(tripId);
  assert.deepEqual(saved.trip.referencePlan,referencePlan);
  assert.deepEqual(saved.trip.referencePlan.days[0].legs.map(l=>l.mode),['rail','walk']);
  assert.equal(saved.trip.revision,2);
 }finally{reopened.close()}
 assert.equal(b.get(tripId),null);
});
test('stale fingerprint, revision or changed protected context leaves draft available',t=>{
 const {access,generation,options}=setup(t),a=access('owner_A');
 assert.throws(()=>a.approve(id,{...options,expectedFingerprint:'wrong'}),{code:'REFERENCE_APPROVAL_STALE'});
 assert.throws(()=>a.approve(id,{...options,approval:{...options.approval,baseRevision:2}}),{code:'REFERENCE_APPROVAL_STALE'});
 assert.throws(()=>a.approve(id,{...options,ownedAppointments:[{...ownedAppointments[0],start:601}]}),{code:'REFERENCE_PROTECTED_CONFLICT'});
 assert.equal(a.get(tripId),null);
 assert.equal(generation.readGenerationJob(id).status,'draft_ready');
 assert.ok(generation.readReferenceGenerationFixture(id));
});
test('expired draft cannot be approved',t=>{
 const {access,options,expire}=setup(t),a=access('owner_A');
 expire();
 assert.throws(()=>a.approve(id,options),{code:'REFERENCE_APPROVAL_STALE'});
 assert.equal(a.get(tripId),null);
});
test('write failure rolls back saved status and retains exact draft',t=>{
 const {access,db,generation,options}=setup(t),a=access('owner_A');
 db.exec("CREATE TRIGGER fixture_save_failure BEFORE INSERT ON owned_trips BEGIN SELECT RAISE(ABORT,'fixture_save_failure'); END");
 assert.throws(()=>a.approve(id,options),/fixture_save_failure/);
 assert.equal(generation.readGenerationJob(id).status,'draft_ready');
 assert.equal(generation.readReferenceGenerationFixture(id).snapshotFingerprint,options.expectedFingerprint);
 assert.equal(a.get(tripId),null);
});

test('common record reader preserves legacy and native plans in the same owner database',t=>{
 const {db,access,options}=setup(t),a=access('owner_A');
 const legacy={id:'legacy-trip',revision:1,days:[{id:'legacy-day',date:'2027-01-03',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]};
 const legacyRecord={schemaVersion:1,kind:'private_trip',trip:legacy,notes:[]};
 db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)').run(legacy.id,'owner_A',1,JSON.stringify(legacyRecord));
 a.approve(id,options);
 const reader=ownedTripRecordReader(db,'owner_A');
 assert.deepEqual(reader.legacy(legacy.id),legacyRecord);
 assert.deepEqual(reader.read(tripId).trip.referencePlan,referencePlan);
 assert.deepEqual(reader.list().map(r=>r.kind),['private_reference_trip','private_trip']);
 assert.throws(()=>reader.legacy(tripId),{code:'REFERENCE_TRIP_REQUIRES_NATIVE_READER'});
 assert.deepEqual(ownedTripRecordReader(db,'owner_B').list(),[]);
});
test('shared reader detects mismatched stored revisions rather than returning stale data',t=>{
 const {db,access,options}=setup(t),a=access('owner_A');
 a.approve(id,options);
 db.prepare('UPDATE owned_trips SET revision=3 WHERE id=?').run(tripId);
 assert.throws(()=>ownedTripRecordReader(db,'owner_A').read(tripId),{code:'TRIP_RECORD_MISMATCH'});
});

test('legacy trip list and edits survive native record; complete internal snapshot retains both',t=>{
 const {base,db,access,options,path}=setup(t),a=access('owner_A');
 const legacy={id:'legacy-trip',revision:1,days:[{id:'legacy-day',date:'2027-01-03',zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1080,mode:'walk',activities:[]}],routes:[]};
 base.create(legacy);
 a.approve(id,options);
 assert.deepEqual(base.list().map(t=>t.id),[legacy.id]);
 assert.equal(base.listStoredTripRecords().length,2);
 assert.deepEqual(base.readStoredTripRecord(tripId).trip.referencePlan,referencePlan);
 assert.throws(()=>base.get(tripId),{code:'REFERENCE_TRIP_REQUIRES_NATIVE_READER'});
 assert.equal(base.save({...legacy,revision:2},1),true);
 const exported=base.exportTravelSnapshot();
 assert.deepEqual(exported.trips.find(r=>r.trip.id===tripId).trip.referencePlan,referencePlan);
 assert.equal(exported.trips.find(r=>r.trip.id===legacy.id).trip.revision,2);
 // Never deliver a partial account export under its old closed schema.
 assert.throws(()=>base.generatePrivacyExport({kind:'export',confirm:true}),{code:'REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
 assert.deepEqual(base.listPrivacyRequests(),[]);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_privacy_exports').get().n,0);
 const other=openOwnedStore(path,{ownerId:'owner_B',clock:()=>now});
 try{
  assert.deepEqual(other.listStoredTripRecords(),[]);
  assert.equal(other.readStoredTripRecord(tripId),null);
  assert.deepEqual(other.exportTravelSnapshot().trips,[]);
 }finally{other.close()}
});

test('legacy account export cannot expose a native draft under the old closed schema',t=>{
 const {base,db}=setup(t);
 const receipt=base.generatePrivacyExport({kind:'export',confirm:true});
 const stored=db.prepare('SELECT body FROM owned_privacy_exports WHERE request_id=?').get(receipt.id).body;
 assert.ok(stored.includes('generationRefs'));
 assert.ok(!stored.includes('Fixture station'));
 assert.throws(()=>base.readPrivacyExport(receipt.id),{code:'REFERENCE_PRIVACY_EXPORT_CONTRACT_REQUIRED'});
});
