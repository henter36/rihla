import {inspectSources} from '../server/research-source-inspection.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {projectDiscoveryCheckpoint,researchActivities} from '../server/research-plan.mjs';
import {discardRestoredGenerationDrafts,purgeExpiredGenerationDrafts} from '../server/generation-job-store.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),id='11111111-1111-4111-8111-111111111111';
const input={destination:'City',startDate:'2027-01-02',endDate:'2027-01-02',preferences:'family',planning:{basePlace:'مركز الوجهة',zone:'Europe/Madrid',mode:'walk',start:540,end:1080}};
const text='1) Forest park — North valley — PLACE: UNKNOWN\nالمدة: 45 دقيقة\nSRC1\n\nImportant notes\nRAW-PROVIDER-MARKER';
const url='https://example.org/park',offset=Array.from(text.slice(0,text.indexOf('SRC1'))).length;
const report={status:'research_candidate',text,citationParts:[{text,annotations:[{url,start_index:offset,end_index:offset+4}]}],sources:[{url}],consultedSources:[{url}],checkedAt:new Date(now).toISOString(),searchCalls:1,raw:{secret:'RAW-PROVIDER-MARKER'}};
const state=()=>({version:1,input,createdAt:now,status:'running',stages:{'provider:discovery':{status:'started',startedAt:now}}});
const complete=()=>{const s=state();s.stages['provider:discovery']={status:'completed',startedAt:now,completedAt:now+1,value:report};return s};
test('structured discovery preserves exact candidates and coverage without raw report or provider calls',async()=>{
 const offline={env:{},localOnly:true,fetcher:async()=>{throw Error('unexpected provider call')}};
 const original=await researchActivities(input,{...offline,reuseReport:report});
 const checkpoint=projectDiscoveryCheckpoint(report,input);
 assert.equal(checkpoint.cards.length,1);
 assert.ok(!JSON.stringify(checkpoint).includes('RAW-PROVIDER-MARKER'));
 assert.equal(checkpoint.citationParts,undefined);assert.equal(checkpoint.text,undefined);
 const restored=await researchActivities(input,{...offline,reuseReport:JSON.parse(JSON.stringify(checkpoint))});
 assert.deepEqual(restored.cards,original.cards);
 assert.deepEqual(restored.preview.coverage,original.preview.coverage);
 assert.deepEqual(restored.unparsedEvidenceBlocks,original.unparsedEvidenceBlocks);
 assert.equal(restored.preview.canApprove,false);
 await assert.rejects(researchActivities({...input,destination:'Other'},{...offline,reuseReport:checkpoint}),{code:'INVALID_DISCOVERY_CHECKPOINT'});
});
test('discovery checkpoint persists with progress, is isolated and expires without restoring old results',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-discovery-checkpoint-')),path=join(dir,'db.sqlite');
 let at=now;const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 try{
  a.claimGenerationJob(id,'normalized');
  a.checkpointGenerationProgress(id,state(),{captureDiscovery:true});
  assert.equal(a.readGenerationDiscovery(id),null);
  a.checkpointGenerationProgress(id,complete(),{captureDiscovery:true});
  assert.equal(b.readGenerationDiscovery(id),null);
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  assert.deepEqual(a.readGenerationDiscovery(id),projectDiscoveryCheckpoint(report,input));
  assert.ok(!db.prepare('SELECT discovery_checkpoint FROM owned_attempts WHERE owner_id=? AND id=?').get('owner_A',id).discovery_checkpoint.includes('RAW-PROVIDER-MARKER'));
  at+=30*60000;
  assert.equal(a.readGenerationDiscovery(id),null);
  purgeExpiredGenerationDrafts(db,at);
  assert.equal(db.prepare('SELECT discovery_checkpoint FROM owned_attempts WHERE owner_id=? AND id=?').get('owner_A',id).discovery_checkpoint,null);
  assert.equal(a.readGenerationProgress(id).stages[0].status,'completed');
  at=now;
  const other='22222222-2222-4222-8222-222222222222';
  a.claimGenerationJob(other,'normalized');a.checkpointGenerationProgress(other,complete(),{captureDiscovery:true});
  assert.ok(a.readGenerationDiscovery(other));discardRestoredGenerationDrafts(db);
  assert.equal(a.readGenerationDiscovery(other),null);
 }finally{db.close();a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});

test('completed primary and supplemental review observations are stored with progress, not replayed across owners',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-review-checkpoints-')),path=join(dir,'db.sqlite');
 let at=now;const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 function review(c){
  const text='1) '+c.id+' — '+c.name+' — '+c.place+' — 2027-01-02 — OPEN 10:00–12:00 SRC1';
  return {status:'research_candidate',text,citationParts:[{text,annotations:[{url,start_index:text.indexOf('SRC1'),end_index:text.length}]}],sources:[{url}],raw:{secret:'RAW-REVIEW-MARKER'}};
 }
 function step(value){return {status:'completed',startedAt:now+2,completedAt:now+3,value}}
 try{
  a.claimGenerationJob(id,'normalized');
  const s=complete(),cards=projectDiscoveryCheckpoint(report,input).cards;
  s.stages.extract_local=step({cards});s.stages['provider:primary_review']=step(review(cards[0]));
  a.checkpointGenerationProgress(id,s,{captureDiscovery:true});
  const prior=a.readGenerationReviews(id);
  assert.equal(prior['provider:primary_review'].findings.length,1);
  assert.equal(b.readGenerationReviews(id),null);
  const supplemental={...cards[0],id:'unified-supplement-1'};
  s.stages.review_primary=step({cards});
  s.stages['provider:supplement_discovery']=step(report);
  s.stages.discover_supplement=step({supplementalCandidates:[supplemental]});
  s.stages['provider:supplement_review']=step(review(supplemental));
  s.stages.review_supplement=step({cards:[supplemental]});
  s.criticalReviewTargetIds=[supplemental.id];
  s.stages['provider:critical_review']=step(review(supplemental));
  a.checkpointGenerationProgress(id,s,{captureDiscovery:true});
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  const restored=a.readGenerationReviews(id);
  assert.deepEqual(restored['provider:primary_review'],prior['provider:primary_review']);
  assert.equal(restored['provider:supplement_review'].findings[0].activityId,supplemental.id);
  assert.equal(restored['provider:critical_review'].findings[0].activityId,supplemental.id);
  assert.deepEqual(restored['provider:supplement_discovery'],projectDiscoveryCheckpoint(report,input,{allowEmpty:true}));
  assert.ok(!JSON.stringify(restored).includes('RAW-REVIEW-MARKER'));
  assert.equal(restored['provider:primary_review'].citationParts,undefined);
  at+=30*60000;assert.equal(a.readGenerationReviews(id),null);
  purgeExpiredGenerationDrafts(db,at);
  assert.equal(db.prepare('SELECT review_checkpoints FROM owned_attempts WHERE owner_id=? AND id=?').get('owner_A',id).review_checkpoints,null);
 }finally{db.close();a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});

test('direct inspection checkpoint survives owner reopen and expires with discovery',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-inspection-checkpoints-')),path=join(dir,'db.sqlite');
 let at=now;const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 try{
  a.claimGenerationJob(id,'normalized');
  const s=complete(),cards=projectDiscoveryCheckpoint(report,input).cards;
  s.hosts=['example.org'];
  const inspection=await inspectSources({input,result:{cards}},{hosts:new Set(s.hosts),fetchPage:async u=>({url:u,html:'<h2>Forest park</h2><p>North valley</p><p>Hours: 10:00–12:00</p>',retrievedAt:new Date(now).toISOString()})});
  s.stages.inspect_primary={status:'completed',startedAt:now+2,completedAt:now+3,value:inspection};
  a.checkpointGenerationProgress(id,s,{captureDiscovery:true});
  assert.equal(b.readGenerationInspections(id),null);
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  assert.deepEqual(a.readGenerationInspections(id),{inspect_primary:inspection});
  at+=30*60000;assert.equal(a.readGenerationInspections(id),null);
  purgeExpiredGenerationDrafts(db,at);
  assert.equal(db.prepare('SELECT inspection_checkpoints FROM owned_attempts WHERE owner_id=? AND id=?').get('owner_A',id).inspection_checkpoints,null);
 }finally{db.close();a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('atomic recovery snapshot keeps input and evidence together, rejects missing evidence and isolates owners',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-recovery-snapshot-')),path=join(dir,'db.sqlite');
 let at=now;const clock=()=>at;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock}),db=new DatabaseSync(path);
 try{
  const raw={requestId:id,destination:input.destination,startDate:input.startDate,endDate:input.endDate,planning:input.planning,fixedAppointments:[{date:input.startDate,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
  a.acceptGenerationQueue(raw);
  assert.equal(a.readGenerationRecoverySnapshot(id),null);
  const {input:normalized,executionToken}=a.takeGenerationExecution(id);
  assert.deepEqual(a.readGenerationRecoverySnapshot(id),{input:normalized,progress:null,results:{},claim:{executionToken,progress:null}});
  const s=complete();s.input=normalized.discoveryInput;
  a.checkpointGenerationProgress(id,s,{captureDiscovery:true,executionToken});
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  const snapshot=a.readGenerationRecoverySnapshot(id);
  assert.deepEqual(snapshot.input,normalized);
  assert.equal(snapshot.input.days[0].activities[0].start,840);
  assert.deepEqual(snapshot.progress,a.readGenerationProgress(id));
  assert.deepEqual(snapshot.results['provider:discovery'],a.readGenerationDiscovery(id));
  assert.equal(b.readGenerationRecoverySnapshot(id),null);
  db.prepare('UPDATE owned_attempts SET discovery_checkpoint=NULL WHERE owner_id=? AND id=?').run('owner_A',id);
  assert.throws(()=>a.readGenerationRecoverySnapshot(id),{code:'STAGE_REQUIRES_REVIEW'});
  db.prepare('UPDATE owned_attempts SET discovery_checkpoint=? WHERE owner_id=? AND id=?').run(JSON.stringify(snapshot.results['provider:discovery']),'owner_A',id);
  at+=30*60000;
  assert.equal(a.readGenerationRecoverySnapshot(id),null);
 }finally{db.close();a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('recovery snapshot refuses a journal with an unresolved external request',()=>{
 const a=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  a.acceptGenerationQueue({requestId:id,destination:input.destination,startDate:input.startDate,endDate:input.endDate,planning:input.planning,consent:true});
  const {input:normalized,executionToken}=a.takeGenerationExecution(id);
  const s=state();s.input=normalized.discoveryInput;
  a.checkpointGenerationProgress(id,s,{captureDiscovery:true,executionToken});
  assert.throws(()=>a.readGenerationRecoverySnapshot(id),{code:'STAGE_REQUIRES_REVIEW'});
 }finally{a.close()}
});
