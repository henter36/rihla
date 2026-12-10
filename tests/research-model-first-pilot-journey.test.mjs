import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {modelFirstDeviceServices,MODEL_FIRST_DEVICE_ENV} from '../server/model-first-device-fixture.mjs';
import {createMeteredV3JourneyServices} from '../server/research-model-first-pilot.mjs';
import {pilotDraftReport,pilotFailureDiagnostics} from '../server/research-v3-pilot-report.mjs';

const url='https://agenda.example.org/fixture';
const env={...MODEL_FIRST_DEVICE_ENV,OPENAI_API_KEY:'synthetic-only',RIHLA_OPENAI_DAILY_LIMIT:'2'};
const blocked=async()=>{throw new Error('UNEXPECTED_EXTERNAL_CALL')};
function envelope(text,annotations){
 return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations}]}],usage:{input_tokens:100,output_tokens:25,input_tokens_details:{cached_tokens:0}}}));
}
function discovery(input){
 const activities=input.planningAvailability.map((d,i)=>{
  const name='Synthetic museum '+(i+1),place='fixture-model-'+(i+1);
  return {name,place,kind:'place',description:'Synthetic cultural visit',quote:name+' — '+place+' — daily 09:00–17:00 — 60 minutes',date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:60,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:'60 minutes',exclusionsEvidence:null,sourceUrl:url,visitProposal:null,scheduleProposal:{date:d.date,start:660}};
 });
 const text=JSON.stringify({schemaVersion:3,activities});
 return envelope(text,activities.map(a=>{
  const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(a.quote)))).length;
  return {type:'url_citation',url,start_index:start+1,end_index:start+2};
 }));
}
function reviewed(input){
 const c=input.candidates[0];
 const text='1) '+c.id+' — '+c.name+' — '+c.place+' — '+input.startDate+' — OPEN 09:00–17:00';
 return envelope(text,[{type:'url_citation',url,start_index:0,end_index:Array.from(text).length}]);
}
test('durable V3 queue uses one ledger for discovery and review, then reopens without model calls',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-v3-journey-')),path=join(dir,'trip.sqlite');
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 let store=openOwnedStore(path,{ownerId:'pilot-test'});
 t.after(()=>{store.close();ledger.close();rmSync(dir,{recursive:true,force:true})});
 const fixture=modelFirstDeviceServices(),calls=[];
 const model=createMeteredV3JourneyServices({ledger,fetcher:async(address,request)=>{
  assert.equal(address,'https://api.openai.com/v1/responses');
  assert.equal(request.redirect,'error');
  const body=JSON.parse(request.body),input=JSON.parse(body.input);
  calls.push(body.text?.format?.name??'review');
  return body.text?.format?discovery(input):reviewed(input);
 }});
 // Synthetic review observations and page reads are reused from the existing
 // fixture. The actual durable coordinator and model request/meter are exercised.
 const journeyServices={...fixture,...model,enrich:async(input,baseline,options)=>{
  const result=await options.discoverer({destination:input.destination,startDate:input.startDate,endDate:input.endDate,candidates:baseline.cards},{profile:'review'});
  assert.equal(result.status,'research_candidate');
  return fixture.enrich(input,baseline);
 }};
 const coordinator=()=>createItineraryGeneration({store,env,fetcher:blocked,durableDrafts:true,fencedRecovery:true,researchStrategy:'model_first',modelFirstVersion:3,journeyServices});
 const generation=coordinator();
 const startDate=new Date(Date.now()+2*86400000).toISOString().slice(0,10),endDate=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
 const requestId='11111111-1111-4111-8111-111111111111';
 generation.acceptQueued({requestId,destination:'Madrid',startDate,endDate,planning:{basePlace:'Synthetic base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true});
 await generation.runQueued(requestId);
 const draft=generation.read(requestId);
 assert.equal(draft.allocationStrategy,'model_schedule_hint');
 assert.equal(draft.trip.days.flatMap(d=>d.activities).length,3);
 assert.ok(draft.trip.days.every(d=>d.activities[0]?.start===660));
 assert.equal(generation.jobStatus(requestId).status,'draft_ready');
 assert.deepEqual(calls,['rihla_model_first_schedule_v3','review']);
 store.close();store=openOwnedStore(path,{ownerId:'pilot-test'});
 const reopened=coordinator().read(requestId);
 assert.deepEqual(reopened.trip,draft.trip);
 const diagnostic=pilotDraftReport(store,requestId,reopened);
 assert.equal(diagnostic.journeyProgress.status,'completed');
 assert.equal(diagnostic.initialCandidateAudit.generatedCandidates,3);
 assert.equal(diagnostic.initialCandidateAudit.unaccounted,0);
 assert.equal(diagnostic.initialCandidateAudit.scheduledTentative,3);
 assert.equal(diagnostic.evidenceSummary.candidates.length,3);
 assert.equal(diagnostic.coverage.scheduledActivities,3);
 assert.ok(diagnostic.initialModelTimingAudit);
 assert.equal(calls.length,2);
 const report=ledger.status(env).providers.find(p=>p.provider==='openai');
 assert.equal(report.attempts,2);
 assert.deepEqual(report.operations.map(o=>[o.operation,o.attempts]),[['discovery',1],['review',1]]);
 await assert.rejects(model.discover({destination:'Madrid'},{env,profile:'supplement'}),{code:'PROVIDER_DAILY_LIMIT_REACHED'});
 assert.equal(calls.length,2);
});

for(const scenario of [
 {name:'incomplete search with citation',status:'incomplete',searchStatus:'in_progress',reason:'max_output_tokens',expected:['RESPONSE_NOT_COMPLETED','NO_COMPLETED_SEARCH']},
 {name:'completed search with JSON links but no annotations',status:'completed',searchStatus:'completed',reason:null,expected:['NO_HTTPS_CITATION']}
]){
 test('V3 pilot reports '+scenario.name+' without retry or draft',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rihla-v3-rejected-'));
  const ledger=openUsageLedger(join(dir,'usage.sqlite')),store=openOwnedStore(join(dir,'trip.sqlite'),{ownerId:'pilot-test'});
  t.after(()=>{store.close();ledger.close();rmSync(dir,{recursive:true,force:true})});
  let calls=0,inspectionCalls=0;
  const model=createMeteredV3JourneyServices({ledger,fetcher:async(_address,request)=>{
   calls++;
   const body=JSON.parse(request.body),input=JSON.parse(body.input);
   const raw=await discovery(input).json();
   raw.status=scenario.status;
   raw.output[0].status=scenario.searchStatus;
   if(scenario.reason)raw.incomplete_details={reason:scenario.reason};
   else raw.output[1].content[0].annotations=[];
   return new Response(JSON.stringify(raw));
  }});
  const generation=createItineraryGeneration({store,env,fetcher:blocked,durableDrafts:true,fencedRecovery:true,researchStrategy:'model_first',modelFirstVersion:3,journeyServices:{...model,inspect:async()=>{inspectionCalls++;throw new Error('UNEXPECTED_INSPECTION')}}});
  const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10),requestId='11111111-1111-4111-8111-111111111111';
  generation.acceptQueued({requestId,destination:'Madrid',startDate:date,endDate:date,planning:{basePlace:'Synthetic base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true});
  await assert.rejects(generation.runQueued(requestId),error=>{
   assert.equal(error.code,'UNSOURCED_RESULT');
   const d=pilotFailureDiagnostics(error);
   assert.deepEqual(d.failedChecks,scenario.expected);
   assert.equal(d.status,scenario.status);
   assert.equal(d.reason,scenario.reason);
   assert.equal(d.searchCalls,1);
   assert.equal(d.completedSearchCalls,scenario.searchStatus==='completed'?1:0);
   assert.equal(d.citations,scenario.reason?1:0);
   assert.equal(d.textParts,1);
   assert.equal(d.outputTokens,25);
   assert.ok(!JSON.stringify(d).includes(url));
   return true;
  });
  assert.equal(calls,1);
  assert.equal(inspectionCalls,0);
  assert.equal(store.readGenerationDraft(requestId),null);
  assert.equal(store.readGenerationJob(requestId).status,'blocked');
  assert.equal(generation.jobStatus(requestId).status,'unknown_outcome');
  assert.equal(ledger.status(env).providers.find(p=>p.provider==='openai').attempts,1);
 });
}
test('pilot failure diagnostic projection cannot leak arbitrary provider error fields',()=>{
 const d=pilotFailureDiagnostics({code:'UNSOURCED_RESULT',diagnostics:{status:'untrusted secret',reason:'private response',searchCalls:-1,completedSearchCalls:0,textParts:1,citations:0,refused:false,outputTokens:42,reasoningTokens:4,raw:'do not disclose'}});
 assert.deepEqual(d,{status:'unknown',reason:null,searchCalls:null,completedSearchCalls:0,textParts:1,citations:0,refused:false,outputTokens:42,reasoningTokens:4,failedChecks:['RESPONSE_NOT_COMPLETED','NO_COMPLETED_SEARCH','NO_HTTPS_CITATION']});
 assert.equal(pilotFailureDiagnostics({code:'OTHER',diagnostics:{raw:'secret'}}),null);
});
