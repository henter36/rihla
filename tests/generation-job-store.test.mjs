import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from '../server/generation-draft-snapshot.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
const id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z'),normalized='{"base":"private lodging","destination":"City"}';
function fixtureDraft(){
 const date='2027-01-02',input=normalizeGeneration({requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true},{now});
 const records=[{id:'a',name:'Park',place:'Venue A',status:'tentative_review_window',issues:[],planningVisitMinutes:45,planningWindows:{[date]:{start:'10:00',end:'16:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[],observations:[{evidence:'raw source page marker'}]},fields:[{field:'venue',value:'Venue A',url:'https://example.org/a',evidence:'raw source page marker'}]}];
 return {preview:assembleItinerary(input,{activities:records},{id:tripId}),records,preferences:input.preferences,fixedCandidateIds:[],alternatives:[],approved:false,routeAudit:{raw:'route response marker'},normalized:'raw private input marker'};
}
test('owner-scoped generation metadata and draft are durable, idempotent and do not retain raw input',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-job-')),path=join(dir,'db.sqlite');let a,b,c,d;
 try{
  let at=now;
  a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>at});
  assert.equal(a.claimGenerationJob(id,normalized).created,true);
  assert.equal(a.claimGenerationJob(id,normalized).created,false);
  assert.throws(()=>a.claimGenerationJob(id,'different'),{code:'GENERATION_REQUEST_ID_REUSED'});
  assert.equal(b.readGenerationJob(id),null);
  assert.equal(b.claimGenerationJob(id,'different').created,true);
  assert.equal(a.completeGenerationJob(id,{tripId,revision:1,expiresAt:at+1800000,draft:fixtureDraft()}).status,'draft_ready');
  assert.equal(b.readGenerationJob(id).status,'started');
  assert.throws(()=>a.completeGenerationJob(id,{tripId,revision:1,expiresAt:at+1800000,draft:fixtureDraft()}),{code:'GENERATION_LEDGER_CONFLICT'});
  a.close();a=null;
  c=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  assert.equal(c.claimGenerationJob(id,normalized).created,false);
  assert.equal(c.readGenerationJob(id).draftTripId,tripId);
  assert.equal(c.readGenerationJob(id).draftRevision,1);
  const restored=c.readGenerationDraft(id);
  assert.deepEqual(restored.preview.trip,fixtureDraft().preview.trip);
  assert.equal(restored.preview.canApprove,false);
  assert.equal(restored.preview.routeReviewAvailable,true);
  assert.equal(b.readGenerationDraft(id),null);
  at+=1800000;
  assert.equal(c.readGenerationJob(id).draftTripId,undefined);
  assert.equal(c.readGenerationDraft(id),null);
  assert.equal(c.claimGenerationJob(id,normalized).created,false);
  d=new DatabaseSync(path);
  const rows=d.prepare('SELECT * FROM owned_attempts').all();
  assert.ok(!JSON.stringify(rows).includes('private lodging'));
  assert.ok(!Object.hasOwn(c.readGenerationJob(id),'input_fingerprint'));
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 }finally{d?.close();c?.close();b?.close();a?.close();rmSync(dir,{recursive:true,force:true})}
});
test('legacy attempts cannot be adopted for a new generation job, and claims stay on the existing ledger',()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  assert.equal(store.claimGeneration(id,now),true);
  assert.equal(store.readGenerationJob(id).managed,false);
  assert.throws(()=>store.claimGenerationJob(id,normalized),{code:'GENERATION_ATTEMPT_ALREADY_RECORDED'});
  assert.throws(()=>store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()}),{code:'GENERATION_LEDGER_CONFLICT'});
  const second='33333333-3333-4333-8333-333333333333';
  assert.equal(store.claimGenerationJob(second,normalized).created,true);
  assert.equal(store.claimGeneration(second,now),false);
  store.finishGeneration(second,'blocked');
  assert.equal(store.claimGenerationJob(second,normalized).job.status,'blocked');
 }finally{store.close()}
});

test('snapshot retains fixed visits and structured source references, never a raw review or route approval',()=>{
 const draft=fixtureDraft(),snapshot=generationDraftSnapshot(draft),restored=restoreGenerationDraftSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.deepEqual(restored.preview.trip,draft.preview.trip);
 assert.deepEqual(restored.preview.model,draft.preview.model);
 assert.equal(restored.preview.canApprove,false);
 for(const marker of ['raw source page marker','route response marker','raw private input marker','routeAudit']){
  assert.ok(!JSON.stringify(snapshot).includes(marker),marker);
 }
});
test('a failed draft write rolls back the status transition and leaves no false ready job',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-atomic-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),raw=new DatabaseSync(path);
 try{
  store.claimGenerationJob(id,normalized);
  raw.exec("CREATE TRIGGER fail_draft BEFORE INSERT ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'test_failure'); END");
  assert.throws(()=>store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()}),/test_failure/);
  assert.equal(store.readGenerationJob(id).status,'started');
  assert.equal(store.readGenerationDraft(id),null);
  raw.exec('DROP TRIGGER fail_draft');
  store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()});
  assert.ok(store.readGenerationDraft(id));
 }finally{raw.close();store.close();rmSync(dir,{recursive:true,force:true})}
});
