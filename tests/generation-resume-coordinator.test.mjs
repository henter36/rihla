import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {newJourneyState} from '../server/research-journey.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {generationWorkerStore} from '../server/generation-worker-auth.mjs';
const id='11111111-1111-4111-8111-111111111111';
const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const raw={requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
const env={RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'agenda.example.org'};
const url='https://agenda.example.org/event';
function discovery(){
 const text='1) Forest park — North valley — PLACE: UNKNOWN\nالمدة: 45 دقيقة\nSRC1',offset=Array.from(text.slice(0,text.indexOf('SRC1'))).length;
 return {status:'research_candidate',text,citationParts:[{text,annotations:[{url,start_index:offset,end_index:offset+4}]}],sources:[{url}],consultedSources:[{url}],searchCalls:1,checkedAt:new Date().toISOString()};
}
const inspection={status:'direct_source_inspection',providerRequests:0,sourceRequests:0,canApprove:false,pages:[],skipped:[],summary:{},note:''};
function services(calls){
 return {discover:async()=>{calls.discovery++;return discovery()},extract:async()=>({cards:[]}),enrich:async()=>({cards:[],supplementalCandidates:[],errors:[]}),inspect:async()=>{calls.inspection++;return inspection},reconcile:()=>({activities:[],preview:{trip:{days:[]}},discovery:{required:false}})};
}
function startCheckpoint(store,sourceBudget=12){
 store.acceptGenerationQueue(raw);
 const first=store.takeGenerationExecution(id),state=newJourneyState(first.input.discoveryInput,['agenda.example.org'],Date.now(),sourceBudget);
 state.sourceRegistry=sourceRegistryTemplate('City');state.status='running';
 state.stages['provider:discovery']={status:'completed',startedAt:state.createdAt,completedAt:state.createdAt,value:discovery()};
 store.checkpointGenerationProgress(id,state,{captureDiscovery:true,executionToken:first.executionToken});
 return {first,state};
}
test('trusted coordinator restores completed discovery after reopening SQLite, preserves fixed appointment, never repeats discovery',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-resume-coordinator-')),path=join(dir,'db.sqlite');
 let store=openOwnedStore(path,{ownerId:'owner_A'});const calls={discovery:0,inspection:0};
 try{
  startCheckpoint(store);store.close();store=null;store=openOwnedStore(path,{ownerId:'owner_A'});
  const generation=createItineraryGeneration({store,env,durableDrafts:true,fencedRecovery:true,journeyServices:services(calls),fetcher:async()=>{throw new Error('unexpected network')}});
  const draft=await generation.resumeQueued(id);
  assert.equal(draft.requestId,id);assert.equal(draft.trip.days[0].activities[0].start,840);
  assert.deepEqual(calls,{discovery:0,inspection:1});
  assert.equal(store.readGenerationJob(id).status,'draft_ready');
  assert.equal(store.readGenerationRecoverySnapshot(id),null);
  assert.equal(await generation.resumeQueued(id),null);
 }finally{store?.close();rmSync(dir,{recursive:true,force:true})}
});
test('coordinator refuses changed policy or unknown outcome before claiming ownership and without network',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A'}),calls={discovery:0,inspection:0};
 try{
  const {first,state}=startCheckpoint(store);
  const old=store.readGenerationRecovery(id);
  const generation=createItineraryGeneration({store,env:{...env,RIHLA_GENERATION_HOSTS:'other.example.org'},durableDrafts:true,fencedRecovery:true,journeyServices:services(calls)});
  await assert.rejects(generation.resumeQueued(id),{code:'STAGE_REQUIRES_REVIEW'});
  assert.deepEqual(store.readGenerationRecovery(id),old);
  state.stages.review_primary={status:'started',startedAt:state.createdAt};
  state.stages['provider:primary_review']={status:'started',startedAt:state.createdAt};
  store.checkpointGenerationProgress(id,state,{captureDiscovery:true,executionToken:first.executionToken});
  await assert.rejects(generation.resumeQueued(id),{code:'STAGE_REQUIRES_REVIEW'});
  assert.deepEqual(calls,{discovery:0,inspection:0});
  assert.equal(store.readGenerationRecovery(id).executionToken,first.executionToken);
 }finally{store.close()}
});
test('fenced dispatch needs explicit internal opt-in; worker recovery capability checks live owner',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A'}),calls={discovery:0,inspection:0};
 let active=true;
 try{
  const regular=generationWorkerStore({store,ownerId:'owner_A',isAccountLive:()=>active});
  assert.equal(regular.readGenerationRecoverySnapshot,undefined);
  const worker=generationWorkerStore({store,ownerId:'owner_A',isAccountLive:()=>active,allowRecovery:true});
  store.acceptGenerationQueue(raw);
  const generation=createItineraryGeneration({store:worker,env,durableDrafts:true,fencedRecovery:true,journeyServices:services(calls)});
  const draft=await generation.runQueued(id);
  assert.equal(draft.trip.days[0].activities[0].start,840);
  assert.deepEqual(calls,{discovery:1,inspection:1});
  active=false;
  assert.throws(()=>worker.readGenerationRecoverySnapshot(id),{code:'GENERATION_WORKER_NOT_AUTHORIZED'});
  const legacy=createItineraryGeneration({store,env,durableDrafts:true});
  await assert.rejects(legacy.resumeQueued(id),{code:'GENERATION_RECOVERY_DISABLED'});
 }finally{store.close()}
});

test('expanded source budget survives trusted coordinator recovery and completed draft restart',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A'}),calls={discovery:0,inspection:0};
 try{
  startCheckpoint(store,24);
  const options={store,env,durableDrafts:true,fencedRecovery:true,journeyServices:services(calls),fetcher:async()=>{throw new Error('unexpected network')}};
  const wrong=createItineraryGeneration(options);
  assert.equal(wrong.canResumeQueued(id),false);
  await assert.rejects(wrong.resumeQueued(id),{code:'STAGE_REQUIRES_REVIEW'});
  assert.deepEqual(calls,{discovery:0,inspection:0});
  const expanded=createItineraryGeneration({...options,sourceBudgetOptions:{expanded:true}});
  assert.equal(expanded.canResumeQueued(id),true);
  const draft=await expanded.resumeQueued(id);
  assert.equal(draft.researchBudget.sourceRequests,24);
  assert.equal(draft.trip.days[0].activities[0].start,840);
  assert.deepEqual(calls,{discovery:0,inspection:1});
  assert.equal(store.readGenerationDraft(id).snapshot.sourceBudget,24);
  const restart=createItineraryGeneration(options);
  assert.equal(restart.read(id).researchBudget.sourceRequests,24);
  assert.deepEqual(calls,{discovery:0,inspection:1});
 }finally{store.close()}
});
