import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {modelFirstDeviceServices,MODEL_FIRST_DEVICE_ENV} from '../server/model-first-device-fixture.mjs';
import {inspectSources} from '../server/research-source-inspection.mjs';
import {structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {projectModelFirstCheckpoint,validateModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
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

test('opt-in uncited V3 durable journey verifies original source before scheduling and retains distinct diagnostics',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-v3-consulted-')),path=join(dir,'trip.sqlite');
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 let store=openOwnedStore(path,{ownerId:'pilot-test'});
 t.after(()=>{store.close();ledger.close();rmSync(dir,{recursive:true,force:true})});
 const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10),requestId='11111111-1111-4111-8111-111111111111';
 const calls=[],reads=[],hosts=new Set(['agenda.example.org']);
 const rawCard=(name,place,sourceUrl=url)=>({name,place,kind:'event',description:'Synthetic concert',quote:name+' — '+place+' — '+date+' 17:00–18:30 — 90 minutes',date,start:'17:00',end:'18:30',priceText:null,bookingUrl:null,scheduleType:'fixed',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:90,dateEvidence:date,hoursEvidence:'17:00–18:30',recurrenceEvidence:null,durationEvidence:'90 minutes',exclusionsEvidence:null,sourceUrl,visitProposal:null,scheduleProposal:{date,start:1020}});
 const first=rawCard('Synthetic evening concert','Concert hall'),other=rawCard('Unverified concert','Other hall'),unknown=rawCard('Unknown URL','Third hall',url+'/invented'),outside=rawCard('Unapproved URL','Fourth hall','https://outside.example.org/event');
 const raw=await envelope(JSON.stringify({schemaVersion:3,activities:[first,other,unknown,outside]}),[]).json();
 const options={modelFirstDefinition:structuredDiscoveryIdentity(3),modelBudgetProfile:'legacy',hosts,consultedSourceFallback:true};
 const checkpoint=projectModelFirstCheckpoint(raw,{destination:'Madrid',startDate:date,endDate:date,preferences:'Local events'},options);
 assert.equal(checkpoint.sources.length,0);
 assert.equal(checkpoint.evidenceBlockCount,0);
 assert.equal(checkpoint.cards.length,2);
 assert.throws(()=>validateModelFirstCheckpoint(checkpoint,{destination:'Madrid',startDate:date,endDate:date,preferences:'Local events'},{...options,consultedSourceFallback:false}),{code:'INVALID_DISCOVERY_CHECKPOINT'});
 const corrupted=structuredClone(checkpoint);corrupted.cards[0].sourceAssociation.observedUrl=url+'/invented';
 assert.throws(()=>validateModelFirstCheckpoint(corrupted,{destination:'Madrid',startDate:date,endDate:date,preferences:'Local events'},options),{code:'INVALID_DISCOVERY_CHECKPOINT'});
 const model=createMeteredV3JourneyServices({ledger,fetcher:async(_address,request)=>{
  const body=JSON.parse(request.body),input=JSON.parse(body.input);
  if(body.text?.format){assert.deepEqual(input.independentReaderCoverage.exactHostnames,['agenda.example.org']);calls.push('discovery');return new Response(JSON.stringify(raw))}
  calls.push('review');
  const text=input.candidates.map((c,i)=>(i+1)+') '+c.id+' — '+c.name+' — '+c.place+' — '+date+' — OPEN 17:00–18:30').join('\n');
  const annotations=text.split('\n').map(line=>{const start=Array.from(text.slice(0,text.indexOf(line))).length;return {type:'url_citation',url,start_index:start,end_index:start+Array.from(line).length}});
  return envelope(text,annotations);
 }});
 const fixture=modelFirstDeviceServices();
 const journeyServices={...model,lookupIndex:fixture.lookupIndex,inspect:(saved,options)=>inspectSources(saved,{...options,fetchPage:async u=>{
  reads.push(u);
  const offset=new Intl.DateTimeFormat('en',{timeZone:'Europe/Madrid',timeZoneName:'longOffset'}).formatToParts(new Date(date+'T12:00:00Z')).find(p=>p.type==='timeZoneName').value.replace('GMT','');
  const html='<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'Event',name:first.name,location:{'@type':'Place',name:first.place},startDate:date+'T17:00:00'+offset,endDate:date+'T18:30:00'+offset,eventStatus:'https://schema.org/EventScheduled'})+'</script>';
  return {url:u,html,format:'html',retrievedAt:new Date().toISOString()};
 }})};
 // Use the real review, extraction and reconciliation; only the external
 // model and HTML reader are injected. Avoid additional paid test requests.
 const coordinator=()=>createItineraryGeneration({store,env,fetcher:blocked,durableDrafts:true,fencedRecovery:true,researchStrategy:'model_first',modelFirstVersion:3,consultedSourceFallback:true,journeyServices:{...journeyServices,supplement:async(saved)=>({...saved.result,supplementalCandidates:[]})}});
 const generation=coordinator();
 generation.acceptQueued({requestId,destination:'Madrid',startDate:date,endDate:date,planning:{basePlace:'Synthetic base',zone:'Europe/Madrid',mode:'walk',start:540,end:1260},consent:true});
 await generation.runQueued(requestId);
 const draft=generation.read(requestId);
 assert.deepEqual(draft.trip.days[0].activities.map(a=>a.title),[first.name]);
 assert.equal(draft.canApprove,false);
 assert.deepEqual(calls,['discovery','review']);
 assert.deepEqual(reads,[url]);
 store.close();store=openOwnedStore(path,{ownerId:'pilot-test'});
 const reopened=coordinator().read(requestId),report=pilotDraftReport(store,requestId,reopened);
 assert.deepEqual(reopened.trip,draft.trip);
 assert.deepEqual(report.consultedSourceAudit.rows.map(r=>r.status),['SOURCE_MATCHED_PENDING_READ','SOURCE_MATCHED_PENDING_READ','SOURCE_NOT_IN_COMPLETED_SEARCH','SOURCE_HOST_NOT_APPROVED']);
 assert.equal(report.consultedSourceAudit.withSourceUrl,4);
 assert.equal(report.consultedSourceAudit.rows[3].hostname,'outside.example.org');
 assert.equal(report.consultedSourceAudit.rows[3].inCompletedSearch,false);
 assert.deepEqual(report.evidenceSummary.candidates.map(c=>[c.sourceBasis,c.consultedSourceDecision]),[['consulted_url','SOURCE_WINDOW_SUPPORTED'],['consulted_url','DIRECT_EVIDENCE_INSUFFICIENT']]);
 assert.equal(report.initialCandidateAudit.unaccounted,0);
 assert.equal(ledger.status(env).providers.find(p=>p.provider==='openai').attempts,2);
 assert.deepEqual(calls,['discovery','review']);
});

test('uncited pilot with no admitted sources preserves supplement failure after reopening an empty draft',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-v3-supplement-failure-')),path=join(dir,'trip.sqlite');
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 let store=openOwnedStore(path,{ownerId:'pilot-test'});
 t.after(()=>{store.close();ledger.close();rmSync(dir,{recursive:true,force:true})});
 const calls=[];
 const model=createMeteredV3JourneyServices({ledger,fetcher:async(_address,request)=>{
  const body=JSON.parse(request.body),input=JSON.parse(body.input);
  if(body.text?.format){
   calls.push('discovery');
   const raw=await discovery(input).json(),part=raw.output[1].content[0];
   const parsed=JSON.parse(part.text);
   for(const activity of parsed.activities)activity.sourceUrl='https://unapproved.example.org/event';
   part.text=JSON.stringify(parsed);part.annotations=[];
   return new Response(JSON.stringify(raw));
  }
  calls.push('supplement');
  return envelope('Synthetic supplement without annotations',[]);
 }});
 const fixture=modelFirstDeviceServices();
 const coordinator=()=>createItineraryGeneration({store,env,fetcher:blocked,durableDrafts:true,fencedRecovery:true,researchStrategy:'model_first',modelFirstVersion:3,consultedSourceFallback:true,journeyServices:{...model,lookupIndex:fixture.lookupIndex}});
 const generation=coordinator(),date=new Date(Date.now()+2*86400000).toISOString().slice(0,10),requestId='11111111-1111-4111-8111-111111111111';
 generation.acceptQueued({requestId,destination:'Madrid',startDate:date,endDate:date,planning:{basePlace:'Synthetic base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true});
 await generation.runQueued(requestId);
 const draft=generation.read(requestId);
 assert.equal(draft.trip.days[0].activities.length,0);
 assert.deepEqual(calls,['discovery','supplement']);
 store.close();store=openOwnedStore(path,{ownerId:'pilot-test'});
 const reopened=coordinator().read(requestId),report=pilotDraftReport(store,requestId,reopened);
 assert.deepEqual(reopened.trip,draft.trip);
 assert.equal(report.supplementFailure.code,'UNSOURCED_RESULT');
 assert.deepEqual(report.supplementFailure.researchDiagnostics.failedChecks,['NO_HTTPS_CITATION']);
 assert.deepEqual(calls,['discovery','supplement']);
});
