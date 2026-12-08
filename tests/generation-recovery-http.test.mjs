import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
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
