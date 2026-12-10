import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {projectJourneyProgress,validateJourneyProgressAdvance,journeyProgressStage} from '../server/generation-journey-progress.mjs';
const id='11111111-1111-4111-8111-111111111111',now=Date.parse('2027-01-01T00:00:00Z');
const state=()=>({version:1,createdAt:now,status:'running',input:{private:'private input marker'},stages:{'provider:discovery':{status:'started',startedAt:now}},result:{raw:'raw result marker'}});
test('progress contains no provider body, source pages or traveler input and cannot regress',()=>{
 const first=projectJourneyProgress(state()),next=state();
 next.stages['provider:discovery']={status:'completed',startedAt:now,completedAt:now+1,value:{raw:'provider response marker'}};
 const complete=projectJourneyProgress(next);
 assert.deepEqual(complete,{version:1,createdAt:now,status:'running',stages:[{name:'provider:discovery',status:'completed',startedAt:now,completedAt:now+1}]});
 assert.doesNotThrow(()=>validateJourneyProgressAdvance(first,complete));
 assert.throws(()=>validateJourneyProgressAdvance(complete,first),{code:'GENERATION_PROGRESS_INVALID'});
 assert.throws(()=>projectJourneyProgress({...next,stages:{unexpected:{status:'started',startedAt:now}}}),{code:'GENERATION_PROGRESS_INVALID'});
 assert.equal(journeyProgressStage(first),'discovery');
 assert.equal(journeyProgressStage({...complete,status:'completed'}),'planning');
});
test('owner-scoped progress persists after restart but does not authorize replay of a provider',()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-journey-progress-')),path=join(dir,'db.sqlite'),clock=()=>now;
 let a=openOwnedStore(path,{ownerId:'owner_A',clock});
 const b=openOwnedStore(path,{ownerId:'owner_B',clock});
 try{
  a.claimGenerationJob(id,'normalized');
  a.checkpointGenerationProgress(id,state());
  assert.equal(b.readGenerationProgress(id),null);
  assert.throws(()=>b.checkpointGenerationProgress(id,state()),{code:'GENERATION_LEDGER_CONFLICT'});
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  assert.deepEqual(a.readGenerationProgress(id),projectJourneyProgress(state()));
  assert.equal(a.claimGenerationJob(id,'normalized').created,false);
  const completed=state();completed.stages['provider:discovery']={status:'completed',startedAt:now,completedAt:now+1,value:{secret:'provider response marker'}};
  a.checkpointGenerationProgress(id,completed);
  assert.ok(!JSON.stringify(a.readGenerationProgress(id)).includes('provider response marker'));
  assert.throws(()=>a.checkpointGenerationProgress(id,state()),{code:'GENERATION_PROGRESS_INVALID'});
 }finally{a?.close();b.close();rmSync(dir,{recursive:true,force:true})}
});

test('pilot supplement failure keeps only known code and sanitized counters, immutable after failure',()=>{
 const initial=state();
 initial.stages['provider:supplement_discovery']={status:'started',startedAt:now+1};
 const after=structuredClone(initial);
 after.stages['provider:supplement_discovery']={status:'failed',startedAt:now+1,pilotFailure:{code:'UNSOURCED_RESULT',researchDiagnostics:{status:'completed',reason:null,completedSearchCalls:1,searchCalls:1,citations:0,textParts:1,refused:false,outputTokens:10,reasoningTokens:2,raw:'private error marker'}}};
 const progress=projectJourneyProgress(after);
 assert.doesNotThrow(()=>validateJourneyProgressAdvance(projectJourneyProgress(initial),progress));
 const failure=progress.stages[1].pilotFailure;
 assert.equal(failure.code,'UNSOURCED_RESULT');
 assert.deepEqual(failure.researchDiagnostics.failedChecks,['NO_HTTPS_CITATION']);
 assert.ok(!JSON.stringify(progress).includes('private error marker'));
 const changed=structuredClone(after);
 changed.stages['provider:supplement_discovery'].pilotFailure.code='PROVIDER_ERROR';
 assert.throws(()=>validateJourneyProgressAdvance(progress,projectJourneyProgress(changed)),{code:'GENERATION_PROGRESS_INVALID'});
 changed.stages['provider:supplement_discovery'].pilotFailure.code='UNEXPECTED_SECRET';
 assert.deepEqual(projectJourneyProgress(changed).stages[1].pilotFailure,{code:'STAGE_FAILED',researchDiagnostics:null});
});
