import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationDraftsForExport} from '../server/generation-job-store.mjs';
import {generationDraftSnapshot,restoreGenerationDraftSnapshot} from '../server/generation-draft-snapshot.mjs';
import {discoverFocusedGap,focusedGapFingerprint} from '../server/generation-focused-replacement.mjs';
import {restoreVerificationContext} from '../server/generation-verification-snapshot.mjs';
import {generationSourceReadiness} from '../server/generation-source-readiness.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
const id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2027-01-01T00:00:00Z'),normalized='{"base":"private lodging","destination":"City"}';
function fixtureDraft(){
 const date='2027-01-02',input=normalizeGeneration({requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true},{now});
 const records=[{id:'a',name:'Park',place:'Venue A',status:'tentative_review_window',issues:[],planningVisitMinutes:45,planningWindows:{[date]:{start:'10:00',end:'16:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[],observations:[{evidence:'raw source page marker'}]},fields:[{field:'venue',value:'Venue A',url:'https://example.org/a',evidence:'raw source page marker'}]}];
 return {preview:assembleItinerary(input,{activities:records},{id:tripId}),records,discoveryInput:{destination:'City'},preferences:input.preferences,fixedCandidateIds:[],alternatives:[],approved:false,routeAudit:{raw:'route response marker'},normalized:'raw private input marker'};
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

test('accepted edit compare-and-swap preserves the latest draft and original expiration across processes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-revision-')),path=join(dir,'db.sqlite');
 let at=now;
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at}),b=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at}),other=openOwnedStore(path,{ownerId:'owner_B',clock:()=>at});
 try{
  const initial=fixtureDraft(),expiresAt=at+1800000;
  a.claimGenerationJob(id,normalized);
  a.completeGenerationJob(id,{tripId,revision:1,expiresAt,draft:initial});
  const next=fixtureDraft();next.preview.trip.revision=2;
  const activity=next.preview.trip.days[0].activities.find(x=>!x.fixed);
  activity.start+=15;
  at+=60000;
  assert.equal(a.updateGenerationDraft(id,1,next,a.readGenerationDraft(id).snapshotFingerprint).draftRevision,2);
  assert.equal(b.readGenerationDraft(id).preview.trip.revision,2);
  assert.deepEqual(b.readGenerationDraft(id).preview.trip,next.preview.trip);
  assert.equal(b.readGenerationJob(id).expiresAt,expiresAt);
  assert.throws(()=>b.updateGenerationDraft(id,1,next,b.readGenerationDraft(id).snapshotFingerprint),{code:'GENERATION_EDIT_STALE'});
  assert.throws(()=>other.updateGenerationDraft(id,1,next),{code:'GENERATION_EDIT_STALE'});
  assert.deepEqual(b.readGenerationDraft(id).preview.trip.days[0].activities.find(x=>x.fixed),initial.preview.trip.days[0].activities.find(x=>x.fixed));
  assert.equal(a.createGeneratedTrip(id,{...initial.preview.trip,revision:2},1,[]),false);
  at=expiresAt;
  const later=structuredClone(next);later.preview.trip.revision=3;
  assert.throws(()=>a.updateGenerationDraft(id,2,later),{code:'GENERATION_EDIT_STALE'});
  assert.equal(a.readGenerationDraft(id),null);
 }finally{other.close();b.close();a.close();rmSync(dir,{recursive:true,force:true})}
});
test('failure during revision write rolls back both the body and revision',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-revision-atomic-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),raw=new DatabaseSync(path);
 try{
  const first=fixtureDraft();
  store.claimGenerationJob(id,normalized);
  store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:first});
  const second=fixtureDraft();second.preview.trip.revision=2;
  raw.exec("CREATE TRIGGER fail_revision BEFORE UPDATE ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'test_failure'); END");
  assert.throws(()=>store.updateGenerationDraft(id,1,second,store.readGenerationDraft(id).snapshotFingerprint),/test_failure/);
  assert.equal(store.readGenerationJob(id).draftRevision,1);
  assert.deepEqual(store.readGenerationDraft(id).preview.trip,first.preview.trip);
  raw.exec('DROP TRIGGER fail_revision');
  store.updateGenerationDraft(id,1,second,store.readGenerationDraft(id).snapshotFingerprint);
  assert.equal(store.readGenerationDraft(id).preview.trip.revision,2);
 }finally{raw.close();store.close();rmSync(dir,{recursive:true,force:true})}
});

test('restored source context preserves exact attribution only under current matching source policy',()=>{
 const draft=fixtureDraft(),url='https://example.org/a',sha256='b'.repeat(64),retrievedAt='2027-01-01T00:00:00Z';
 const registry=sourceRegistryTemplate('City');registry.languages=['en'];
 Object.assign(registry.categories.find(c=>c.category==='organizers'),{access:'public_review_allowed',basis:'fixture',sources:[{id:'organizer',name:'Organizer',host:'example.org',pathPrefix:'/a',language:'en',activityTypes:[],basis:'fixture'}]});
 Object.assign(draft.records[0].fields[0],{sourcePeriodYear:null,sha256,retrievedAt});
 draft.verificationContext={destination:'City',hosts:new Set(['example.org']),registry,inspection:{pages:[{url,status:'retrieved',sha256,retrievedAt,html:'raw page marker',activities:[{activityId:'a',matchedEvents:[],textEvidence:{context:'raw page marker'}},{activityId:'removed',matchedEvents:[]}]}]}};
 const snapshot=generationDraftSnapshot(draft),restored=restoreGenerationDraftSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.ok(!JSON.stringify(snapshot).includes('raw page marker'));
 assert.deepEqual(restored.snapshot.verificationEvidence,snapshot.verificationEvidence);
 const options={destination:'City',hosts:new Set(['example.org']),registry,records:restored.snapshot.records};
 const context=restoreVerificationContext(restored.snapshot.verificationEvidence,options);
 assert.equal(context.inspection.pages[0].activities.length,1);
 const audit=generationSourceReadiness(restored.preview.trip,options.records,context);
 assert.equal(audit.stops.find(x=>x.activityId==='a').registeredPrimarySourceCount,1);
 assert.equal(audit.ready,0);
 const changed=restoreVerificationContext(snapshot.verificationEvidence,{...options,registry:sourceRegistryTemplate('City')});
 assert.equal(changed.registry,undefined);
 assert.equal(generationSourceReadiness(restored.preview.trip,options.records,changed).stops.find(x=>x.activityId==='a').registeredPrimarySourceCount,0);
 const revoked=restoreVerificationContext(snapshot.verificationEvidence,{...options,hosts:new Set()});
 assert.equal(revoked.inspection.pages.length,0);
 assert.equal(revoked.hosts.size,0);
 assert.equal(restoreVerificationContext(snapshot.verificationEvidence,{...options,destination:'Other'}),null);
});

test('focused gap claim survives restart and revision changes, isolates owners and expires with the draft',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-gap-')),path=join(dir,'db.sqlite');
 let at=now,a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>at});
 try{
  const key=focusedGapFingerprint({input:{destination:'City'},gap:{date:'2027-01-02',earliest:'10:00',latest:'11:00'}}),other='d'.repeat(64),expiresAt=at+1800000;
  for(const store of [a,b]){
   store.claimGenerationJob(id,normalized);
   store.completeGenerationJob(id,{tripId,revision:1,expiresAt,draft:fixtureDraft()});
  }
  assert.equal(a.claimGenerationFocusedGap(id,1,key),true);
  assert.equal(a.claimGenerationFocusedGap(id,1,key),false);
  a.close();a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>at});
  assert.equal(a.claimGenerationFocusedGap(id,1,key),false);
  assert.equal(b.claimGenerationFocusedGap(id,1,key),true);
  const edited=fixtureDraft();edited.preview.trip.revision=2;
  a.updateGenerationDraft(id,1,edited,a.readGenerationDraft(id).snapshotFingerprint);
  assert.throws(()=>a.claimGenerationFocusedGap(id,1,other),{code:'GENERATION_EDIT_STALE'});
  assert.equal(a.claimGenerationFocusedGap(id,2,key),false);
  assert.equal(a.claimGenerationFocusedGap(id,2,other),true);
  at=expiresAt;
  assert.throws(()=>a.claimGenerationFocusedGap(id,2,'e'.repeat(64)),{code:'GENERATION_EDIT_STALE'});
 }finally{b.close();a.close();rmSync(dir,{recursive:true,force:true})}
});
test('focused research claims the gap before the external call and does not replay an uncertain prior attempt',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  store.claimGenerationJob(id,normalized);
  store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()});
  function draft(){
   const d=fixtureDraft();
   return {...d,requestId:id,discoveryInput:{destination:'City',preferences:'local'},verificationContext:{destination:'City',hosts:new Set(['example.org']),inspection:{pages:[]}}};
  }
  let calls=0;
  const services={current:()=>true,clock:()=>now,rest:15,reserve:30,claimAttempt:store.claimGenerationFocusedGap,research:async()=>{calls++;throw Error('uncertain')}};
  const prepared={dayId:'d1',replaced:{activityId:'a'}};
  await discoverFocusedGap(draft(),prepared,services);
  assert.equal(calls,1);
  await discoverFocusedGap(draft(),prepared,services);
  assert.equal(calls,1);
 }finally{store.close()}
});

test('focused research is durable before exposure and cannot overwrite a concurrent draft checkpoint',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-focused-result-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),other=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now});
 try{
  const initial=fixtureDraft(),expiresAt=now+1800000;
  initial.verificationContext={destination:'City',hosts:new Set(['example.org']),inspection:{pages:[]}};
  store.claimGenerationJob(id,normalized);
  store.completeGenerationJob(id,{tripId,revision:1,expiresAt,draft:initial});
  const first=store.readGenerationDraft(id);
  const d={...initial,requestId:id,snapshotFingerprint:first.snapshotFingerprint,discoveryInput:{destination:'City'}};
  const fresh={...initial.records[0],id:'replacement-1',name:'Museum',place:'Museum venue'};
  let calls=0;
  const services={current:()=>true,clock:()=>now,rest:15,reserve:30,claimAttempt:store.claimGenerationFocusedGap,checkpointResult:store.checkpointGenerationFocusedResult,research:async()=>{
   calls++;
   return {status:'focused_replacement_reviewed',records:[fresh],verificationContext:d.verificationContext};
  }};
  const prepared={dayId:'d1',replaced:{activityId:'a'}};
  await discoverFocusedGap(d,prepared,services);
  assert.equal(calls,1);
  assert.equal(d.records.length,2);
  const restored=other.readGenerationDraft(id);
  assert.equal(restored.snapshot.records.length,2);
  assert.equal(restored.snapshot.records[1].id,fresh.id);
  assert.deepEqual(restored.preview.trip,first.preview.trip);
  assert.equal(restored.job.draftRevision,1);
  assert.equal(restored.job.expiresAt,expiresAt);
  assert.equal(restored.snapshotFingerprint,d.snapshotFingerprint);
  const edit=fixtureDraft();edit.preview.trip.revision=2;
  assert.throws(()=>other.updateGenerationDraft(id,1,edit,first.snapshotFingerprint),{code:'GENERATION_EDIT_STALE'});
  const again={...initial,requestId:id,snapshotFingerprint:restored.snapshotFingerprint,records:restored.snapshot.records,discoveryInput:{destination:'City'}};
  await discoverFocusedGap(again,prepared,services);
  assert.equal(calls,1);
 }finally{other.close();store.close();rmSync(dir,{recursive:true,force:true})}
});
test('failed focused result checkpoint exposes no new candidate and leaves the claim non-replayable',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  const initial=fixtureDraft();
  initial.verificationContext={destination:'City',hosts:new Set(['example.org']),inspection:{pages:[]}};
  store.claimGenerationJob(id,normalized);
  store.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:initial});
  const d={...initial,requestId:id,snapshotFingerprint:store.readGenerationDraft(id).snapshotFingerprint,discoveryInput:{destination:'City'}};
  let calls=0;
  const services={current:()=>true,clock:()=>now,rest:15,reserve:30,claimAttempt:store.claimGenerationFocusedGap,checkpointResult:()=>{throw Error('checkpoint failure')},research:async()=>{
   calls++;
   return {status:'focused_replacement_reviewed',records:[{...initial.records[0],id:'new',name:'Museum',place:'Museum'}],verificationContext:d.verificationContext};
  }};
  const prepared={dayId:'d1',replaced:{activityId:'a'}};
  await assert.rejects(discoverFocusedGap(d,prepared,services),/checkpoint failure/);
  assert.equal(d.records.length,1);
  assert.equal(store.readGenerationDraft(id).snapshot.records.length,1);
  await discoverFocusedGap({...initial,requestId:id,discoveryInput:{destination:'City'}},prepared,services);
  assert.equal(calls,1);
 }finally{store.close()}
});

test('draft export projection reads the caller transaction, isolates owners and excludes expired drafts and provider internals',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-generation-export-')),path=join(dir,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),b=openOwnedStore(path,{ownerId:'owner_B',clock:()=>now}),db=new DatabaseSync(path);
 try{
  a.claimGenerationJob(id,normalized);
  b.claimGenerationJob(id,'other input');
  a.completeGenerationJob(id,{tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()});
  db.exec('BEGIN');
  const entries=generationDraftsForExport(db,'owner_A',now);
  assert.equal(entries.length,1);
  assert.equal(entries[0].requestId,id);
  assert.deepEqual(entries[0].trip,fixtureDraft().preview.trip);
  assert.equal(entries[0].trip.days[0].activities.find(x=>x.fixed).start,840);
  assert.deepEqual(generationDraftsForExport(db,'owner_B',now),[]);
  assert.deepEqual(generationDraftsForExport(db,'owner_A',now+1800000),[]);
  db.exec('COMMIT');
  const serialized=JSON.stringify(entries);
  for(const key of ['input_fingerprint','snapshotFingerprint','focused_gap_keys','verificationEvidence','raw source page marker','route response marker','raw private input marker','auditSampleId']){
   assert.ok(!serialized.includes(key),key);
  }
  assert.equal(a.readGenerationDraft(id).job.status,'draft_ready');
 }finally{db.close();b.close();a.close();rmSync(dir,{recursive:true,force:true})}
});

test('a stale or missing execution token cannot publish a recovered draft',()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  const date='2027-01-02';
  store.acceptGenerationQueue({requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true});
  const first=store.takeGenerationExecution(id);
  const recovered=store.claimGenerationRecovery(id,store.readGenerationRecovery(id));
  const args={tripId,revision:1,expiresAt:now+1800000,draft:fixtureDraft()};
  assert.throws(()=>store.completeGenerationJob(id,{...args,executionToken:first.executionToken}),{code:'GENERATION_LEDGER_CONFLICT'});
  assert.throws(()=>store.completeGenerationJob(id,args),{code:'GENERATION_LEDGER_CONFLICT'});
  assert.equal(store.readGenerationDraft(id),null);
  assert.equal(store.completeGenerationJob(id,{...args,executionToken:recovered.executionToken}).status,'draft_ready');
  assert.equal(store.readGenerationDraft(id).preview.trip.days[0].activities.find(x=>x.fixed).start,840);
  assert.equal(store.readGenerationRecovery(id),null);
  assert.equal(store.readRetainedGenerationInput(id),null);
 }finally{store.close()}
});
