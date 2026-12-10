import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {researchActivities} from '../server/research-plan.mjs';
import {reconcileEvidenceWithEligibleVisitProposals} from '../server/research-unified.mjs';
import {modelPlanningAvailability} from '../server/model-planning-availability.mjs';
import {discoverStructured} from '../server/research-model-first-provider.mjs';
import {structuredDiscoveryDefinition,structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {projectModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
import {newJourneyState} from '../server/research-journey.mjs';
import {sourceRegistryTemplate} from '../server/research-source-coverage.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
import gj from '../mobile/ui/generation-job.cjs';
const id='11111111-1111-4111-8111-111111111111',waiting='22222222-2222-4222-8222-222222222222',unknown='33333333-3333-4333-8333-333333333333';
const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10),url='https://agenda.example.org/event';
const raw={requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
function discovery(){
 const text='1) Forest park — North valley — PLACE: UNKNOWN\nالمدة: 45 دقيقة\nSRC1',offset=Array.from(text.slice(0,text.indexOf('SRC1'))).length;
 return {status:'research_candidate',text,citationParts:[{text,annotations:[{url,start_index:offset,end_index:offset+4}]}],sources:[{url}],consultedSources:[{url}],searchCalls:1,checkedAt:new Date().toISOString()};
}
function seed(store,requestId,completed){
 store.acceptGenerationQueue({...raw,requestId});
 const {input,executionToken}=store.takeGenerationExecution(requestId),state=newJourneyState(input.discoveryInput,['agenda.example.org']);
 state.sourceRegistry=sourceRegistryTemplate('City');state.status='running';
 state.stages['provider:discovery']={status:'started',startedAt:state.createdAt};
 if(completed){state.stages['provider:discovery']={...state.stages['provider:discovery'],status:'completed',completedAt:state.createdAt,value:discovery()}}
 store.checkpointGenerationProgress(requestId,state,{captureDiscovery:true,executionToken});
}
const inspection={status:'direct_source_inspection',providerRequests:0,sourceRequests:0,canApprove:false,pages:[],skipped:[],summary:{},note:''};
test('synthetic startup resumes a saved result through authenticated job HTTP and mobile state, never retries uncertain provider',{timeout:20000},async t=>{
 let release,entered,discoveries=0,inspections=0;
 const gate=new Promise(r=>{release=r}),started=new Promise(r=>{entered=r});
 const services={discover:async()=>{discoveries++;throw new Error('unexpected discovery')},extract:async()=>({cards:[]}),enrich:async()=>({cards:[],supplementalCandidates:[],errors:[]}),inspect:async()=>{inspections++;entered();await gate;return inspection},reconcile:()=>({activities:[],preview:{trip:{days:[]}},discovery:{required:false}}),supplement:async()=>{throw new Error('unexpected supplement')},lookupIndex:async()=>{throw new Error('unexpected index')}};
 const fixture=createOwnedSessionFixture({generationRecovery:{services,prepare(store,index){if(index===0){seed(store,id,true);seed(store,waiting,true);seed(store,unknown,false)}}},generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{release();if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port;
 async function get(account,path,expected){
  const response=await fetch(base+path,{headers:{Authorization:'Bearer '+account.token}});
  assert.equal(response.status,expected);assert.equal(response.headers.get('cache-control'),'no-store');
  return response.json();
 }
 try{
  await started;
  const running=await get(a,'/itineraries/jobs/'+id,200);
  assertCurrentResponse('readItineraryJob',200,running);
  assert.equal(running.status,'running');assert.equal(gj.jobOutcome(running).kind,'wait');
  const queued=await get(a,'/itineraries/jobs/'+waiting,200);
  assertCurrentResponse('readItineraryJob',200,queued);
  assert.equal(queued.status,'queued');assert.equal(gj.jobOutcome(queued).kind,'wait');
  assert.equal((await get(a,'/itineraries/jobs/'+unknown,200)).status,'unknown_outcome');
  await get(b,'/itineraries/jobs/'+waiting,404);
  await get(b,'/itineraries/jobs/'+id,404);
  await get(b,'/itineraries/'+id,404);
  release();await fixture.runGenerationSchedule();
  const ready=await get(a,'/itineraries/jobs/'+id,200);
  assertCurrentResponse('readItineraryJob',200,ready);
  assert.equal(ready.status,'draft_ready');assert.equal(gj.jobOutcome(ready).kind,'draft');
  const draft=await get(a,'/itineraries/'+id,200);
  assertCurrentResponse('readItinerary',200,draft);
  assert.equal(draft.trip.id,ready.draftTripId);assert.equal(draft.trip.days[0].activities[0].start,840);
  assert.equal((await fixture.runGenerationSchedule()).draftReady,1);
  assert.equal((await get(a,'/itineraries/jobs/'+waiting,200)).status,'draft_ready');
  assert.equal((await fixture.runGenerationSchedule()).failed,1);
  const unresolved=await get(a,'/itineraries/jobs/'+unknown,200);
  assert.equal(unresolved.status,'unknown_outcome');assert.match(gj.jobOutcome(unresolved).text,/لن نعيد البحث تلقائيًا/);
  assert.equal((await fixture.runGenerationSchedule()).idle,2);
  assert.equal(discoveries,0);assert.equal(inspections,2);
  await get(b,'/itineraries/'+id,404);
 }finally{release()}
});
test('fixture recovery requires complete synthetic service set and explicit scheduled host',()=>{
 assert.throws(()=>createOwnedSessionFixture({generationRecovery:{services:{},prepare(){}}}),/FIXTURE_GENERATION_RECOVERY_INVALID/);
 assert.throws(()=>createOwnedSessionFixture({generationRecovery:{services:{},prepare(){}},generationSchedule:{intervalMs:100}}),/FIXTURE_GENERATION_RECOVERY_INVALID/);
});

function structuredResponse(version=2){
 const quote='Museum — Venue A — daily 09:00–17:00 — 75 minutes';
 const activity={name:'Museum',place:'Venue A',kind:'place',description:'Collection',quote,date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:75,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:'75 minutes',exclusionsEvidence:null,sourceUrl:url,visitProposal:null};
 const text=JSON.stringify({schemaVersion:version,activities:[version===3?{...activity,scheduleProposal:{date,start:660}}:activity]}),offset=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url,start_index:offset+1,end_index:offset+2}]}]}]};
}
for(const version of [2,3]){
 test('authenticated synthetic HTTP model_first V'+version+' organizes the draft and protects fixed visits',async t=>{
 let discoveries=0,transportCalls=0;
 const noNetwork=async()=>{throw new Error('unexpected provider')};
 const services={
  discover:noNetwork,discoverStructured:async(context,options)=>{
   discoveries++;
   if(version===3)assert.deepEqual(context.planningAvailability,[{date,intervals:[{start:570,end:795},{start:915,end:1050}]}]);
   else assert.equal(context.planningAvailability,undefined);
   assert.ok(!JSON.stringify(context).includes('Private lodging'));
   assert.ok(!JSON.stringify(context).includes('Venue F'));
   if(version===2)return structuredResponse(version);
   const definition=structuredDiscoveryIdentity(version),expected=structuredDiscoveryDefinition(version);
   return discoverStructured(context,{...options,env:{...options.env,OPENAI_API_KEY:'offline-fixture-key'},modelFirstDefinition:definition,fetcher:async(address,request)=>{
    transportCalls++;
    assert.equal(address,'https://api.openai.com/v1/responses');
    const sent=JSON.parse(request.body);
    assert.equal(sent.model,'synthetic-fixture-model');
    assert.equal(sent.instructions,expected.instructions);
    assert.deepEqual(sent.text.format,expected.format);
    assert.deepEqual(JSON.parse(sent.input),context);
    assert.equal(sent.store,false);
    return new Response(JSON.stringify(structuredResponse(version)));
   }});
  },extract:researchActivities,
  enrich:async(b,r)=>({cards:r.cards.map(c=>({...c,sourceReview:{observations:[{activityId:c.id,date,state:'open',start:'09:00',end:'17:00',sources:[{url}],evidence:'fixture'}]}})),supplementalCandidates:[],errors:[{stage:'review',code:'FIXTURE_NO_SUPPLEMENT'}]}),
  inspect:async()=>({...inspection,sourceRequests:1,pages:[{url,status:'retrieved',format:'html',sha256:'a'.repeat(64),retrievedAt:new Date().toISOString(),activities:[{activityId:'activity-1',textEvidence:{matches:[{context:'Museum\nLocation: Venue A\nHours: 09:00–17:00',excerpt:'Museum',matchedName:'Museum',page:null,observedTimeTokens:['09:00','17:00'],observedDateTokens:[]}]}}]}]}),
  reconcile:reconcileEvidenceWithEligibleVisitProposals,supplement:noNetwork,lookupIndex:async()=>({status:'index_examined',hints:[],venues:[],sessions:[]})
 };
 assert.throws(()=>createOwnedSessionFixture({generationRecovery:{researchStrategy:'model_first',services:{...services,discoverStructured:undefined},prepare(){}},generationSchedule:{intervalMs:100}}),/FIXTURE_GENERATION_RECOVERY_INVALID/);
 const fixture=createOwnedSessionFixture({generationRecovery:{researchStrategy:'model_first',modelFirstVersion:version,services,prepare(){}},generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');await fixture.runGenerationSchedule();
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port;
 async function request(account,path,body,status){
  const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+account.token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const result=await response.json();assert.equal(response.status,status,JSON.stringify(result));assert.equal(response.headers.get('cache-control'),'no-store');return result;
 }
 const accepted=await request(a,'/itineraries/jobs',raw,202);
 assertCurrentResponse('acceptItineraryJob',202,accepted);assert.equal(discoveries,0);
 await request(b,'/itineraries/jobs/'+id,undefined,404);
 await fixture.runGenerationSchedule();
 const ready=await request(a,'/itineraries/jobs/'+id,undefined,200);
 assertCurrentResponse('readItineraryJob',200,ready);assert.equal(ready.status,'draft_ready');
 const draft=await request(a,'/itineraries/'+id,undefined,200);
 assertCurrentResponse('readItinerary',200,draft);assert.equal(draft.trip.id,ready.draftTripId);
 assert.equal(draft.trip.days[0].activities.find(x=>x.id==='user-fixed-1').start,840);
 assert.equal(draft.trip.days[0].activities.find(x=>x.id==='activity-1').duration,75);
 if(version===3)assert.equal(draft.trip.days[0].activities.find(x=>x.id==='activity-1').start,660);
 assert.equal(draft.canApprove,false);
 assert.equal(draft.initialCandidateAudit,undefined);assert.equal(draft.initialModelTimingAudit,undefined);
 fixture.inspectOwner(a.id,store=>{
  const saved=store.readGenerationDraft(id);
  assert.equal(saved.snapshot.initialCandidateAudit.unaccounted,0);
  assert.equal(saved.snapshot.initialCandidateAudit.scheduledTentative,1);
  if(version===3){
   assert.equal(saved.snapshot.allocationStrategy,'model_schedule_hint');
   assert.deepEqual(saved.snapshot.initialModelTimingAudit,{revision:1,retained:1,considered:1,baselineMatched:0,finalMatched:1,adopted:true});
  }else assert.equal(saved.snapshot.initialModelTimingAudit,undefined);
 });
 await request(b,'/itineraries/'+id,undefined,404);
 assert.deepEqual(await request(a,'/itineraries/jobs',raw,200),ready);
 await fixture.runGenerationSchedule();assert.equal(discoveries,1);assert.equal(transportCalls,version===3?1:0);
});
}

test('V3 persisted discovery resumes before assembly without a second model request',async t=>{
 let discoveries=0;
 const noNetwork=async()=>{throw new Error('unexpected provider')};
 const services={
  discover:noNetwork,discoverStructured:async()=>{discoveries++;return structuredResponse(3)},extract:researchActivities,
  enrich:async(b,r)=>({cards:r.cards.map(c=>({...c,sourceReview:{observations:[{activityId:c.id,date,state:'open',start:'09:00',end:'17:00',sources:[{url}],evidence:'fixture'}]}})),supplementalCandidates:[],errors:[{stage:'review',code:'FIXTURE_NO_SUPPLEMENT'}]}),
  inspect:async()=>({...inspection,sourceRequests:1,pages:[{url,status:'retrieved',format:'html',sha256:'a'.repeat(64),retrievedAt:new Date().toISOString(),activities:[{activityId:'activity-1',textEvidence:{matches:[{context:'Museum\nLocation: Venue A\nHours: 09:00–17:00',excerpt:'Museum',matchedName:'Museum',page:null,observedTimeTokens:['09:00','17:00'],observedDateTokens:[]}]}}]}]}),
  reconcile:reconcileEvidenceWithEligibleVisitProposals,supplement:noNetwork,lookupIndex:noNetwork
 };
 const fixture=createOwnedSessionFixture({generationRecovery:{researchStrategy:'model_first',modelFirstVersion:3,services,prepare(store,index){
  if(index!==0)return;
  store.acceptGenerationQueue(raw);
  const {input,executionToken}=store.takeGenerationExecution(id),state=newJourneyState(input.discoveryInput,['agenda.example.org'],Date.now(),undefined,'legacy','model_first');
  state.sourceRegistry=sourceRegistryTemplate('City');state.status='running';
  state.modelFirstModel='synthetic-fixture-model';state.modelFirstDefinition=structuredDiscoveryIdentity(3);state.modelAvailability=modelPlanningAvailability(input);
  state.stages['provider:discovery']={status:'completed',startedAt:state.createdAt,completedAt:state.createdAt,modelFirstDefinition:state.modelFirstDefinition,value:projectModelFirstCheckpoint(structuredResponse(3),input.discoveryInput,{modelFirstDefinition:state.modelFirstDefinition})};
  store.checkpointGenerationProgress(id,state,{captureDiscovery:true,executionToken});
 }},generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');await fixture.runGenerationSchedule();
 const account=fixture.accounts[0],base='http://127.0.0.1:'+fixture.server.address().port;
 const response=await fetch(base+'/itineraries/'+id,{headers:{Authorization:'Bearer '+account.token}});
 const draft=await response.json();assert.equal(response.status,200,JSON.stringify(draft));assertCurrentResponse('readItinerary',200,draft);
 assert.equal(draft.trip.days[0].activities.find(a=>a.id==='activity-1').start,660);
 assert.equal(draft.trip.days[0].activities.find(a=>a.id==='user-fixed-1').start,840);
 assert.equal(discoveries,0);
});
