import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {readGenerationStatus} from '../server/generation-job-status.mjs';
const run=promisify(execFile);
const id='11111111-1111-4111-8111-111111111111';
const owner='owner_A',date=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
const raw={requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
const storeUrl=new URL('../server/owned-store.mjs',import.meta.url).href;
const generationUrl=new URL('../server/itinerary-generation.mjs',import.meta.url).href;
const worker=`
import {openOwnedStore} from ${JSON.stringify(storeUrl)};
import {createItineraryGeneration} from ${JSON.stringify(generationUrl)};
import {appendFileSync} from 'node:fs';
const [path,log,owner,id,mode,strategy='legacy',model='fixture-model']=process.argv.slice(1);
const store=openOwnedStore(path,{ownerId:owner});
const url='https://agenda.example.org/event';
const calls=[];
function record(stage){calls.push(stage);appendFileSync(log,stage+'\\n')}
const services={
 lookupIndex:async()=>({status:'index_examined',venues:[],sessions:[],hints:[]}),
 discover:async()=>{
  record('discovery');
  if(mode==='interrupt-in-provider'){process.exit(72)}
  const text='1) Forest park — North valley — PLACE: UNKNOWN\\nالمدة: 45 دقيقة\\nSRC1';
  const offset=Array.from(text.slice(0,text.indexOf('SRC1'))).length;
  return {status:'research_candidate',text,citationParts:[{text,annotations:[{url,start_index:offset,end_index:offset+4}]}],sources:[{url}],consultedSources:[{url}],searchCalls:1,checkedAt:new Date().toISOString()};
 },
 extract:async()=>{
  if(mode==='interrupt-after-provider'){process.exit(71)}
  return {cards:[]};
 },
 enrich:async()=>({cards:[],supplementalCandidates:[],errors:[]}),
 inspect:async()=>{record('inspection');return {status:'direct_source_inspection',providerRequests:0,sourceRequests:0,canApprove:false,pages:[],skipped:[],summary:{},note:''}},
 reconcile:()=>({activities:[],preview:{trip:{days:[]}},discovery:{required:false}})
};
try{
 const generation=createItineraryGeneration({store,env:{RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'agenda.example.org',OPENAI_API_KEY:'fixture',OPENAI_MODEL:model},researchStrategy:strategy,durableDrafts:true,fencedRecovery:true,journeyServices:services,fetcher:async(address,request)=>{
  if(strategy!=='model_first'||address!=='https://api.openai.com/v1/responses')throw new Error('unexpected network');
  record('structured');
  if(mode==='interrupt-in-provider')process.exit(72);
  const body=JSON.parse(request.body);
  if(body.model!==model||body.text.format.name!=='rihla_model_first_visit_v2')throw new Error('wrong model request');
  const date=new Date(Date.now()+2*86400000).toISOString().slice(0,10);
  const quote='Forest park — North valley — '+date+' 10:00–11:00';
  const activity={name:'Forest park',place:'North valley',kind:'event',description:'Fixture',quote,date,start:'10:00',end:'11:00',priceText:null,bookingUrl:null,scheduleType:'fixed',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:date,hoursEvidence:'10:00–11:00',recurrenceEvidence:null,durationEvidence:null,exclusionsEvidence:null,sourceUrl:url,visitProposal:null};
  const text=JSON.stringify({schemaVersion:2,activities:[activity]}),offset=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
  return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url,start_index:offset+1,end_index:offset+2}]}]}]}));
 }});
 let result,code=null;
 try{result=mode.startsWith('interrupt')?await generation.runQueued(id):await generation.resumeQueued(id)}
 catch(e){code=e.code??'UNEXPECTED_ERROR'}
 const status=readStatus();
 function readStatus(){return store.readGenerationJob(id)?.status??null}
 console.log(JSON.stringify({calls,code,status,requestId:result?.requestId??null,fixedStart:result?.trip.days[0].activities[0].start??null}));
}finally{store.close()}
`;
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-process-recovery-')),path=join(dir,'db.sqlite'),log=join(dir,'calls.log'),store=openOwnedStore(path,{ownerId:owner});
 t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})});
 store.acceptGenerationQueue(raw);
 const child=async(mode,scope=owner,strategy='legacy',model='fixture-model')=>{
  const {stdout}=await run(process.execPath,['--input-type=module','-e',worker,path,log,scope,id,mode,strategy,model],{timeout:20000});
  return JSON.parse(stdout);
 };
 return {store,child,history:()=>readFileSync(log,'utf8').trim().split('\n')};
}
test('process exit after a durable provider result: a new process resumes the same request without repeating discovery',async t=>{
 const {store,child,history}=fixture(t);
 await assert.rejects(child('interrupt-after-provider'),{code:71});
 const journal=store.readGenerationProgress(id);
 assert.equal(journal.stages.find(s=>s.name==='provider:discovery').status,'completed');
 assert.equal(journal.stages.find(s=>s.name==='extract_local').status,'started');
 assert.deepEqual(history(),['discovery']);
 assert.equal(readGenerationStatus(store,id).status,'unknown_outcome');
 assert.deepEqual(await child('resume','owner_B'),{calls:[],code:null,status:null,requestId:null,fixedStart:null});
 assert.deepEqual(await child('resume'),{calls:['inspection'],code:null,status:'draft_ready',requestId:id,fixedStart:840});
 assert.deepEqual(history(),['discovery','inspection']);
 assert.equal(readGenerationStatus(store,id).status,'draft_ready');
 assert.equal(store.readGenerationDraft(id).snapshot.trip.days[0].activities[0].start,840);
 assert.deepEqual(await child('resume'),{calls:[],code:null,status:'draft_ready',requestId:null,fixedStart:null});
});
test('process exit during an external call: unknown result remains blocked from automatic replay',async t=>{
 const {store,child,history}=fixture(t);
 await assert.rejects(child('interrupt-in-provider'),{code:72});
 assert.equal(store.readGenerationProgress(id).stages.find(s=>s.name==='provider:discovery').status,'started');
 const original=store.readGenerationRecovery(id);
 assert.deepEqual(await child('resume'),{calls:[],code:'STAGE_REQUIRES_REVIEW',status:'started',requestId:null,fixedStart:null});
 assert.deepEqual(history(),['discovery']);
 assert.deepEqual(store.readGenerationRecovery(id),original);
 assert.equal(readGenerationStatus(store,id).status,'unknown_outcome');
 assert.equal(store.readGenerationDraft(id),null);
});

test('structured generation uses the same durable worker and refuses a changed strategy or model before replay',async t=>{
 const {store,child,history}=fixture(t);
 await assert.rejects(child('interrupt-after-provider',owner,'model_first'),{code:71});
 const journal=store.readGenerationProgress(id),checkpoint=store.readGenerationDiscovery(id);
 assert.equal(journal.stages.find(s=>s.name==='provider:discovery').status,'completed');
 assert.equal(checkpoint.researchStrategy,'model_first');
 assert.deepEqual(checkpoint.modelFirstDefinition,structuredDiscoveryIdentity(2));
 assert.deepEqual(journal.stages.find(s=>s.name==='provider:discovery').modelFirstDefinition,checkpoint.modelFirstDefinition);
 assert.equal(checkpoint.cards.length,1);
 assert.deepEqual(history(),['structured']);
 for(const [strategy,model] of [['legacy','fixture-model'],['model_first','different-model']]){
  const result=await child('resume',owner,strategy,model);
  assert.equal(result.code,'STAGE_REQUIRES_REVIEW');assert.deepEqual(result.calls,[]);
 }
 assert.equal(store.readGenerationJob(id).status,'started');
 assert.deepEqual(await child('resume',owner,'model_first'),{calls:['inspection'],code:null,status:'draft_ready',requestId:id,fixedStart:840});
 assert.deepEqual(history(),['structured','inspection']);
});
test('structured unknown provider outcome is not retried',async t=>{
 const {store,child,history}=fixture(t);
 await assert.rejects(child('interrupt-in-provider',owner,'model_first'),{code:72});
 assert.equal(store.readGenerationProgress(id).stages.find(s=>s.name==='provider:discovery').status,'started');
 const result=await child('resume',owner,'model_first');
 assert.equal(result.code,'STAGE_REQUIRES_REVIEW');assert.deepEqual(result.calls,[]);
 assert.deepEqual(history(),['structured']);
});
