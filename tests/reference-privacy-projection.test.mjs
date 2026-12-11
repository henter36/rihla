import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationJobAccess} from '../server/generation-job-store.mjs';
import {referencePrivacyProjectionAccess} from '../server/reference-privacy-projection.mjs';
import {referenceFixtureApprovalAccess} from '../server/reference-fixture-approval.mjs';

const now=Date.parse('2027-01-01T00:00:00Z'),expiresAt=now+60000;
const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444'];
const tripId='55555555-5555-4555-8555-555555555555';
const fact={basis:'unknown',verification:'unchecked',sourceIds:[],checkedAt:null};
const place={name:'Fixture hotel',address:null,identity:fact,location:fact};
const plan={version:1,strategy:'reference_model',readiness:'conditional',sources:[],issues:[],days:[
 {id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,startPlace:place,endPlace:place,visits:[],legs:[],preliminaryOptions:[],freeTimeNote:null}
]};
const question={question:'متى السفر؟',reason:'essential_date_missing'};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-native-export-')),path=join(dir,'db.sqlite');
 const base=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();base.close();rmSync(dir,{recursive:true,force:true})});
 const store=generationJobAccess(db,'owner_A',{clock:()=>now,referenceFixtures:true});
 const access=ownerId=>referencePrivacyProjectionAccess(db,{ownerId,referenceFixtures:true});
 return {db,store,access};
}
test('native privacy export stores references only, rereads owner-scoped temporary results and honors original expiry',t=>{
 const {store,access}=fixture(t),a=access('owner_A'),other=access('owner_B');
 store.claimGenerationJob(ids[0],'draft');
 store.completeReferenceGenerationFixture(ids[0],{tripId,revision:1,expiresAt,draft:{referencePlan:plan}});
 store.claimGenerationJob(ids[1],'question');
 store.completeReferenceQuestionFixture(ids[1],{question,expiresAt});
 store.claimGenerationJob(ids[2],'partial');
 store.completeReferencePartialFixture(ids[2],{partial:{plan,startDate:'2027-01-02',endDate:'2027-01-03'},expiresAt});
 const refs=a.capture(now);
 assert.deepEqual(refs,{drafts:[{requestId:ids[0],tripId,revision:1,expiresAt}],outcomes:[{requestId:ids[1],expiresAt},{requestId:ids[2],expiresAt}]});
 const before=a.read(refs,now);
 assert.deepEqual(before.generationDrafts,[{requestId:ids[0],expiresAt:new Date(expiresAt).toISOString(),trip:{id:tripId,revision:1},referencePlan:plan}]);
 assert.deepEqual(before.generationOutcomes,[{requestId:ids[1],expiresAt:new Date(expiresAt).toISOString(),outcome:{status:'needs_input',...question}},{requestId:ids[2],expiresAt:new Date(expiresAt).toISOString(),outcome:{status:'partial_plan',plan,missingDates:['2027-01-03']}}]);
 const empty={generationDrafts:[],generationOutcomes:[]};
 assert.deepEqual(other.read(refs,now),empty);
 assert.deepEqual(a.read(refs,expiresAt),empty);
 store.claimGenerationJob(ids[3],'later question');
 store.completeReferenceQuestionFixture(ids[3],{question,expiresAt});
 assert.deepEqual(a.read(refs,now),before);
 assert.deepEqual(a.read({...refs,drafts:[{...refs.drafts[0],revision:2}],outcomes:[]},now),empty);
 assert.throws(()=>a.read({drafts:[],outcomes:[{requestId:'bad',expiresAt}]},now),{code:'REFERENCE_PRIVACY_PROJECTION_INVALID'});
});
test('native saved trip export does not reconstruct legacy days and disappears from temporary draft read',t=>{
 const {db,store,access}=fixture(t),a=access('owner_A');
 store.claimGenerationJob(ids[0],'draft');
 store.completeReferenceGenerationFixture(ids[0],{tripId,revision:1,expiresAt,draft:{referencePlan:plan}});
 const refs=a.capture(now),stored=store.readReferenceGenerationFixture(ids[0]);
 const approval=referenceFixtureApprovalAccess(db,{ownerId:'owner_A',clock:()=>now,referenceFixtures:true});
 approval.approve(ids[0],{approval:{saveMode:'planning',baseRevision:1,acceptTentativeActivities:true},expectedFingerprint:stored.snapshotFingerprint,ownedAppointments:[]});
 assert.deepEqual(a.read(refs,now),{generationDrafts:[],generationOutcomes:[]});
 assert.deepEqual(a.savedTrips(),[{schemaVersion:2,kind:'private_reference_trip',trip:{id:tripId,revision:2,referencePlan:plan}}]);
 assert.deepEqual(access('owner_B').savedTrips(),[]);
 assert.throws(()=>referencePrivacyProjectionAccess(db,{ownerId:'owner_A'}),{code:'REFERENCE_PRIVACY_PROJECTION_INVALID'});
});

test('native review outcome is exported only within its owner scope and original expiry',t=>{
 const {store,access}=fixture(t),a=access('owner_A'),other=access('owner_B');
 const diagnostics=[{code:'PROTECTED_MISSING',dayId:'d1',subjectId:'protected-1'}];
 const review={plan,diagnostics};
 store.claimGenerationJob(ids[0],'review');
 store.completeReferenceReviewFixture(ids[0],{review,expiresAt});
 const refs=a.capture(now);
 assert.deepEqual(refs,{drafts:[],outcomes:[{requestId:ids[0],expiresAt}]});
 const expected={generationDrafts:[],generationOutcomes:[{requestId:ids[0],
  expiresAt:new Date(expiresAt).toISOString(),outcome:{status:'review_needed',plan,diagnostics}}]};
 assert.deepEqual(a.read(refs,now),expected);
 assert.deepEqual(other.read(refs,now),{generationDrafts:[],generationOutcomes:[]});
 assert.deepEqual(a.read(refs,expiresAt),{generationDrafts:[],generationOutcomes:[]});
 assert.deepEqual(a.read({...refs,outcomes:[{requestId:ids[0],expiresAt:expiresAt+1}]},now),
  {generationDrafts:[],generationOutcomes:[]});
 assert.deepEqual(a.savedTrips(),[]);
});
