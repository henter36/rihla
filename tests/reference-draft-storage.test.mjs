import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationJobAccess,generationDraftsForExport} from '../server/generation-job-store.mjs';
import {referenceDraftSnapshot,restoreReferenceDraftSnapshot} from '../server/reference-draft-snapshot.mjs';

const id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z');
const fact={basis:'model_estimate',verification:'unchecked',sourceIds:[],checkedAt:null};
const place={name:'Fixture station',address:null,identity:fact,location:fact};
const endPlace={...place,name:'Fixture hotel in second city'};
const visit={id:'v1',title:'Visit',place,kind:'place',protectedActivityId:null,start:600,durationMinutes:60,
 duration:fact,dateEvidence:fact,hours:fact,openingStart:null,openingEnd:null,summary:{text:'Description',fact},
 price:null,priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null,readiness:'conditional'};
const option={id:'o1',title:'Unverified event',place,intendedDate:'2027-01-02',proposedStart:null,dateEvidence:fact,reason:'Date unknown'};
const leg={id:'l1',fromId:'d1:start',toId:'v1',mode:'rail',departAt:'2027-01-02T09:00:00+01:00',
 arriveAt:'2027-01-02T10:00:00+01:00',durationMinutes:60,duration:fact,note:null};
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:1080,startPlace:place,endPlace,
 visits:[visit],legs:[leg],preliminaryOptions:[option],freeTimeNote:null};
const referencePlan={version:1,strategy:'reference_model',days:[day],sources:[],readiness:'conditional',issues:[]};
const draft={referencePlan};
const options={tripId,revision:1,expiresAt:now+1800000,draft};
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-reference-draft-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now});
 const db=new DatabaseSync(path);
 let at=now;
 t.after(()=>{db.close();store.close();rmSync(dir,{recursive:true,force:true})});
 return {db,store,path,access:ownerId=>generationJobAccess(db,ownerId,{clock:()=>at,referenceFixtures:true}),advance:()=>{at=options.expiresAt}};
}
test('reference snapshot round trip preserves native transport modes and alternatives',()=>{
 const snapshot=referenceDraftSnapshot({tripId,revision:1,referencePlan});
 assert.deepEqual(restoreReferenceDraftSnapshot(JSON.parse(JSON.stringify(snapshot))),snapshot);
 assert.equal(snapshot.referencePlan.days[0].legs[0].mode,'rail');
 assert.equal(snapshot.referencePlan.days[0].endPlace.name,endPlace.name);
 assert.deepEqual(snapshot.referencePlan.days[0].preliminaryOptions,[option]);
});
test('snapshot rejects raw model claims, fabricated verification and unexpected fields',()=>{
 const snapshot=referenceDraftSnapshot({tripId,revision:1,referencePlan});
 for(const patch of [{verification:'supported'},{checkedAt:'2027-01-01T00:00:00Z'},{sourceIds:['fake']},{citations:[]}]){
  const bad=structuredClone(snapshot);
  Object.assign(bad.referencePlan.days[0].visits[0].duration,patch);
  assert.throws(()=>restoreReferenceDraftSnapshot(bad),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
 }
 assert.throws(()=>restoreReferenceDraftSnapshot({...snapshot,raw:'fixture secret'}),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
});
test('existing generation ledger stores the native draft atomically and isolates owners across reopen',t=>{
 const {store,access,path,advance,db}=fixture(t),a=access('owner_A'),b=access('owner_B');
 assert.equal(store.completeReferenceGenerationFixture,undefined);
 a.claimGenerationJob(id,'fixture request');
 const ready=a.completeReferenceGenerationFixture(id,options);
 assert.equal(ready.status,'draft_ready');
 assert.equal(b.readReferenceGenerationFixture(id),null);
 assert.throws(()=>a.completeReferenceGenerationFixture(id,options),{code:'GENERATION_LEDGER_CONFLICT'});
 const reopened=new DatabaseSync(path);
 try{
  const c=generationJobAccess(reopened,'owner_A',{clock:()=>now,referenceFixtures:true});
  const recovered=c.readReferenceGenerationFixture(id);
  assert.deepEqual(recovered.snapshot.referencePlan,referencePlan);
  assert.equal(recovered.snapshotFingerprint,ready.snapshotFingerprint);
  assert.deepEqual(generationDraftsForExport(reopened,'owner_A',now)[0].referencePlan,referencePlan);
  assert.deepEqual(generationDraftsForExport(reopened,'owner_B',now),[]);
 }finally{reopened.close()}
 assert.throws(()=>store.readGenerationDraft(id),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
 assert.throws(()=>store.claimGenerationFocusedGap(id,1,'a'.repeat(64)),{code:'REFERENCE_DRAFT_REQUIRES_REFERENCE_READER'});
 assert.equal(store.createGeneratedTrip(id,{id:tripId,revision:2,days:[],routes:[]},1,[],undefined,undefined,[],ready.snapshotFingerprint),false);
 assert.equal(store.get(tripId),null);
 advance();
 assert.equal(a.readReferenceGenerationFixture(id),null);
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
});
test('failure writing reference body rolls back the original attempt state',t=>{
 const {access,db}=fixture(t),a=access('owner_A');
 a.claimGenerationJob(id,'fixture request');
 db.exec("CREATE TRIGGER fail_reference BEFORE INSERT ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'fixture_failure'); END");
 assert.throws(()=>a.completeReferenceGenerationFixture(id,options),/fixture_failure/);
 assert.equal(a.readGenerationJob(id).status,'started');
 assert.equal(a.readReferenceGenerationFixture(id),null);
});
