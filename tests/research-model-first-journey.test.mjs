import test from 'node:test';
import assert from 'node:assert/strict';
import {newJourneyState,restorePolicyBoundJourneyState,runJourney} from '../server/research-journey.mjs';
import {journeyPolicyFingerprint} from '../server/generation-journey-policy.mjs';
import {projectJourneyProgress} from '../server/generation-journey-progress.mjs';
import {discoverStructured} from '../server/research-model-first-provider.mjs';
import {researchActivities} from '../server/research-plan.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22',preferences:'culture'};
const hosts=['example.org'],url='https://example.org/event';
const quote='Session — Venue — 2026-12-22 10:00–11:00';
function response(){
 const card={name:'Session',place:'Venue',kind:'event',description:'Synthetic session',quote,date:'2026-12-22',start:'10:00',end:'11:00',priceText:null,bookingUrl:null,scheduleType:'fixed',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:'2026-12-22',hoursEvidence:'10:00–11:00',recurrenceEvidence:null,durationEvidence:null,exclusionsEvidence:null,sourceUrl:url};
 const text=JSON.stringify({activities:[card]});
 const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
 return {status:'completed',raw:'RAW-ONLY-MARKER',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url,start_index:start+1,end_index:start+2}]}]}]};
}
function fixture(){
 const calls=[];
 const services={validate:x=>x,discover:async()=>{throw new Error('unexpected legacy provider')},discoverStructured:async()=>{calls.push('structured');return response()},extract:researchActivities,
  enrich:async(b,r)=>({cards:r.cards,supplementalCandidates:[],errors:[]}),
  inspect:async()=>({status:'direct_source_inspection',providerRequests:0,canApprove:false,pages:[],skipped:[],sourceRequests:0,summary:{},note:''}),
  reconcile:(s)=>({activities:s.result.cards,discovery:{required:false}}),
  supplement:async()=>{throw new Error('unexpected supplement')}};
 return {services,calls,env:{},fetcher:async()=>{throw new Error('unexpected network')}};
}
test('model_first policy binds strategy without changing the legacy fingerprint',()=>{
 const legacy=newJourneyState(input,hosts),structured=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 assert.equal(journeyPolicyFingerprint(legacy),journeyPolicyFingerprint({...legacy,researchStrategy:'legacy'}));
 assert.notEqual(journeyPolicyFingerprint(legacy),journeyPolicyFingerprint(structured));
 assert.throws(()=>newJourneyState(input,hosts,Date.now(),undefined,'legacy','unknown'),{code:'STAGE_REQUIRES_REVIEW'});
 assert.throws(()=>restorePolicyBoundJourneyState(input,hosts,null,projectJourneyProgress(structured),{}),{code:'STAGE_REQUIRES_REVIEW'});
});
test('structured discovery uses runJourney and resumes its durable checkpoint without repeating discovery',async()=>{
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 let progress,checkpoint;
 await assert.rejects(runJourney(state,{...f,save:s=>{
  if(s.stages['provider:discovery']?.status==='completed'&&!s.stages.extract_local){
   progress=projectJourneyProgress(s);checkpoint=structuredClone(s.stages['provider:discovery'].value);
   throw new Error('simulated stop after checkpoint');
  }
 }}),/simulated stop/);
 assert.equal(checkpoint.researchStrategy,'model_first');
 assert.equal(checkpoint.cards.length,1);
 assert.equal(checkpoint.generatedCandidates,1);
 assert.deepEqual(checkpoint.candidateTrace,[{index:0,disposition:'selected_for_review',candidateId:'activity-1',evidenceId:'e1'}]);
 assert.ok(!JSON.stringify(checkpoint).includes('RAW-ONLY-MARKER'));
 assert.deepEqual(f.calls,['structured']);
 const resumed=restorePolicyBoundJourneyState(input,hosts,null,progress,{'provider:discovery':checkpoint},undefined,{researchStrategy:'model_first'});
 const result=await runJourney(resumed,{...f,save:()=>{}});
 assert.deepEqual(f.calls,['structured']);
 assert.equal(result.activities[0].name,'Session');
 assert.equal(result.activities[0].verification,'independent_source_check_pending');
});
test('model_first checkpoint uses existing owner-scoped database, not raw provider response',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-model-first-')),path=join(dir,'db.sqlite');
 const id='11111111-1111-4111-8111-111111111111',f=fixture();
 let a=openOwnedStore(path,{ownerId:'owner_A'});
 const b=openOwnedStore(path,{ownerId:'owner_B'});
 try{
  a.claimGenerationJob(id,'normalized');
  const state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
  await runJourney(state,{...f,save:s=>{if(s.status!=='completed')a.checkpointGenerationProgress(id,s,{captureDiscovery:true})}});
  assert.equal(b.readGenerationDiscovery(id),null);
  a.close();a=openOwnedStore(path,{ownerId:'owner_A'});
  const checkpoint=a.readGenerationDiscovery(id);
  assert.equal(checkpoint.researchStrategy,'model_first');
  assert.equal(checkpoint.cards.length,1);
 assert.equal(checkpoint.generatedCandidates,1);
 assert.deepEqual(checkpoint.candidateTrace,[{index:0,disposition:'selected_for_review',candidateId:'activity-1',evidenceId:'e1'}]);
  assert.ok(!JSON.stringify(checkpoint).includes('RAW-ONLY-MARKER'));
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
test('model_first cannot silently fall back to legacy if the structured service is absent',async()=>{
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 delete f.services.discoverStructured;
 await assert.rejects(runJourney(state,{...f,save:()=>{}}),{code:'MODEL_FIRST_UNAVAILABLE'});
 assert.deepEqual(f.calls,[]);
});

test('internal journey sends structured discovery through the metered transport adapter and checkpoints the result',async()=>{
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 const requests=[];
 f.services.discoverStructured=discoverStructured;
 f.services.lookupIndex=async()=>({status:'index_examined',hints:[{sourceUrl:url}],venues:[],sessions:[]});
 const result=await runJourney(state,{...f,env:{OPENAI_API_KEY:'fixture',OPENAI_MODEL:'gpt-5-mini'},fetcher:async(address,options)=>{
  assert.equal(address,'https://api.openai.com/v1/responses');
  const body=JSON.parse(options.body);requests.push(body);
  assert.equal(body.text.format.type,'json_schema');
  assert.equal(body.store,false);
  const context=JSON.parse(body.input);
  assert.deepEqual(context.sourceHints,[url]);
  assert.ok(context.discoveryBrief);
  return new Response(JSON.stringify(response()));
 },save:()=>{}});
 assert.equal(requests.length,1);
 assert.equal(state.stages['provider:discovery'].value.cards.length,1);
 assert.ok(!JSON.stringify(state.stages['provider:discovery'].value).includes('RAW-ONLY-MARKER'));
 assert.equal(result.activities[0].verification,'independent_source_check_pending');
});

test('invalid structured response is metered once, durably failed and never replayed',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-invalid-structured-'));
 const ledger=openUsageLedger(join(dir,'usage.sqlite')),store=openOwnedStore(join(dir,'jobs.sqlite'),{ownerId:'owner_A'});
 const id='11111111-1111-4111-8111-111111111111';
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 const env={OPENAI_API_KEY:'fixture',OPENAI_MODEL:'fixture-model',RIHLA_OPENAI_DAILY_LIMIT:'5',RIHLA_OPENAI_RATES_JSON:JSON.stringify({'fixture-model':{inputUsdPerMillion:2,cachedUsdPerMillion:0.5,outputUsdPerMillion:8,searchUsdPerCall:0.01}})};
 let calls=0;
 try{
  store.claimGenerationJob(id,'normalized');
  f.services.discoverStructured=(body,options)=>discoverStructured(body,{...options,ledger});
  const raw=response();
  raw.output[1].content[0].text=raw.output[1].content[0].text.slice(0,-1)+',"unexpected":true}';
  raw.usage={input_tokens:1000,input_tokens_details:{cached_tokens:200},output_tokens:500,output_tokens_details:{reasoning_tokens:100}};
  const options={...f,env,fetcher:async(address)=>{
   assert.equal(address,'https://api.openai.com/v1/responses');calls++;return new Response(JSON.stringify(raw));
  },save:s=>store.checkpointGenerationProgress(id,s,{captureDiscovery:true})};
  await assert.rejects(runJourney(state,options),{code:'INVALID_EXTRACTION'});
  const progress=store.readGenerationProgress(id);
  assert.equal(progress.stages.find(s=>s.name==='provider:discovery').status,'failed');
  assert.equal(store.readGenerationDiscovery(id),null);
  assert.throws(()=>restorePolicyBoundJourneyState(input,hosts,null,progress,{},undefined,{researchStrategy:'model_first'}),{code:'STAGE_REQUIRES_REVIEW'});
  await assert.rejects(runJourney(state,{...options,save:()=>{}}),{code:'STAGE_REQUIRES_REVIEW'});
  assert.equal(calls,1);
  const usage=ledger.status(env).providers.find(p=>p.provider==='openai');
  assert.equal(usage.attempts,1);
  const event=usage.reportedUsage[0];
  assert.equal(event.responses,1);assert.equal(event.inputTokens,1000);assert.equal(event.outputTokens,500);
  assert.equal(event.reportedSearchCalls,1);assert.equal(event.pricedAttempts,1);
  assert.ok(Math.abs(event.estimatedReportedUsageUsd-0.0157)<1e-10);
 }finally{store.close();ledger.close();rmSync(dir,{recursive:true,force:true})}
});

test('bound definition is in progress and checkpoint; changed or missing version cannot resume',async()=>{
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 state.modelFirstDefinition=structuredDiscoveryIdentity(1);
 let progress,checkpoint;
 await assert.rejects(runJourney(state,{...f,save:s=>{
  if(s.stages['provider:discovery']?.status==='completed'&&!s.stages.extract_local){
   progress=projectJourneyProgress(s);checkpoint=structuredClone(s.stages['provider:discovery'].value);throw new Error('stop');
  }
 }}),/stop/);
 assert.deepEqual(checkpoint.modelFirstDefinition,state.modelFirstDefinition);
 assert.deepEqual(progress.stages[0].modelFirstDefinition,state.modelFirstDefinition);
 const options={researchStrategy:'model_first',modelFirstDefinition:state.modelFirstDefinition};
 for(const wrong of [undefined,structuredDiscoveryIdentity(2),{version:1,fingerprint:'a'.repeat(64)}]){
  assert.throws(()=>restorePolicyBoundJourneyState(input,hosts,null,progress,{'provider:discovery':checkpoint},undefined,{...options,modelFirstDefinition:wrong}),{code:'STAGE_REQUIRES_REVIEW'});
 }
 const bad={...checkpoint,modelFirstDefinition:structuredDiscoveryIdentity(2)};
 assert.throws(()=>restorePolicyBoundJourneyState(input,hosts,null,progress,{'provider:discovery':bad},undefined,options),{code:'STAGE_REQUIRES_REVIEW'});
 const resumed=restorePolicyBoundJourneyState(input,hosts,null,progress,{'provider:discovery':checkpoint},undefined,options);
 await runJourney(resumed,{...f,save:()=>{}});
 assert.deepEqual(f.calls,['structured']);
});
test('V1 response cannot satisfy a request bound to V2',async()=>{
 const f=fixture(),state=newJourneyState(input,hosts,Date.now(),undefined,'legacy','model_first');
 state.modelFirstDefinition=structuredDiscoveryIdentity(2);
 await assert.rejects(runJourney(state,{...f,save:()=>{}}),{code:'INVALID_EXTRACTION'});
 assert.equal(state.stages['provider:discovery'].status,'failed');
 assert.deepEqual(f.calls,['structured']);
});
