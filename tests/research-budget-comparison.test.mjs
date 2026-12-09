import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {discover} from '../server/providers.mjs';
import {researchActivities} from '../server/research-plan.mjs';
import {enrichResearch} from '../server/research-enrich.mjs';
import {unifiedResearch,reconcileEvidence} from '../server/research-unified.mjs';
import {inspectSources} from '../server/research-source-inspection.mjs';
import {newJourneyState,runJourney,journeySummary} from '../server/research-journey.mjs';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {evaluateCoverage} from '../server/research-quality.mjs';

// Same saved synthetic discoveries and review evidence for both profiles.
// No actual transport, provider latency, token usage or invoice is measured.
const input=normalizeGeneration({
 requestId:'11111111-1111-4111-8111-111111111111',destination:'Synthetic city',
 startDate:'2027-01-02',endDate:'2027-01-08',
 planning:{basePlace:'Private hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},
 consent:true
},{now:Date.parse('2027-01-01T00:00:00Z')});
const host='agenda.example.org';
const events=input.days.flatMap((d,i)=>['10','12','14'].map((h,j)=>({
 name:'Session '+(i*3+j+1),place:'Venue '+(i*3+j+1),date:d.date,
 start:h+':00',end:String(Number(h)+1)+':00',url:'https://'+host+'/event-'+(i*3+j+1)
})));
const byName=new Map(events.map(e=>[e.name,e]));
function citedResponse(entries,header){
 let text='';const annotations=[];
 for(const [i,e] of entries.entries()){
  const prefix=(i+1)+') '+header(e)+'\n';
  const at=Array.from(text+prefix).length;
  annotations.push({type:'url_citation',url:e.url,start_index:at,end_index:at+3});
  text+=prefix+'SRC\n\n';
 }
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:entries.map(e=>({url:e.url}))}},{type:'message',content:[{type:'output_text',text,annotations}]}]};
}
function modelResponse(body){
 const data=JSON.parse(body.input);
 if(data.candidates){
  const selected=data.candidates.map(c=>({...byName.get(c.name),id:c.id}));
  return citedResponse(selected,e=>e.id+' — '+e.name+' — '+e.place+' — '+e.date+' — OPEN '+e.start+'–'+e.end);
 }
 const selected=data.uncoveredDates?[...events.slice(16),...events.slice(0,7)]:events.slice(0,16);
 return citedResponse(selected,e=>e.name+' — '+e.place+' — FIXED '+e.date+' '+e.start+'–'+e.end);
}
async function measure(profile,sourceBudget){
 const calls=[],reads=[];
 const state=newJourneyState(input.discoveryInput,[host],Date.now(),sourceBudget,profile);
 const fetcher=async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/responses');
  const body=JSON.parse(options.body);
  assert.ok(!body.input.includes('Private hotel'));
  calls.push({tools:body.max_tool_calls,tokens:body.max_output_tokens});
  return new Response(JSON.stringify(modelResponse(body)));
 };
 const services={
  validate:x=>x,discover,extract:researchActivities,enrich:enrichResearch,
  inspect:(saved,options)=>inspectSources(saved,{...options,fetchPage:async url=>{
   reads.push(url);return {url,html:'<p>Synthetic source, no additional evidence</p>',retrievedAt:'2026-12-08T00:00:00Z'};
  }}),
  reconcile:reconcileEvidence,supplement:unifiedResearch
 };
 const start=performance.now();
 const result=await runJourney(state,{services,fetcher,env:{OPENAI_API_KEY:'synthetic-key',OPENAI_MODEL:'test-model'},save:()=>{}});
 const draft=assembleItinerary(input,result,{modelBudgetProfile:profile});
 const quality=evaluateCoverage(draft,input.preferences),summary=journeySummary(state);
 assert.equal(draft.canApprove,false);assert.equal(draft.bookingExecuted,false);
 assert.equal(summary.providerRequestsAttempted,calls.length);
 assert.ok(calls.reduce((n,c)=>n+c.tools,0)<=summary.budget.toolCalls);
 assert.ok(calls.reduce((n,c)=>n+c.tokens,0)<=summary.budget.outputTokens);
 assert.equal(new Set(reads).size,reads.length);
 assert.ok(reads.length<=sourceBudget);
 return {profile,candidates:result.activities.length,scheduled:draft.coverage.scheduledActivities,daysCovered:draft.coverage.daysWithActivities,undercovered:quality.undercoveredDates.length,visitMinutes:quality.activityMinutes,providerRequests:calls.length,sourceRequests:reads.length,requestedToolCeiling:calls.reduce((n,c)=>n+c.tools,0),requestedOutputCeiling:calls.reduce((n,c)=>n+c.tokens,0),localElapsedMs:Math.round(performance.now()-start),actualProviderCost:null,actualProviderLatency:null};
}
test('compare legacy and expanded profiles on identical seven-day synthetic source evidence',async t=>{
 const legacy=await measure('legacy',12),expanded=await measure('expanded_v1',24);
 t.diagnostic('RIHLA_BUDGET_COMPARISON '+JSON.stringify({legacy,expanded}));
 assert.equal(expanded.scheduled,21);
 assert.equal(expanded.daysCovered,7);
 assert.equal(expanded.undercovered,0);
 assert.ok(legacy.scheduled<expanded.scheduled);
 assert.ok(legacy.undercovered>expanded.undercovered);
 assert.ok(legacy.visitMinutes<expanded.visitMinutes);
 assert.equal(legacy.actualProviderCost,null);
 assert.equal(expanded.actualProviderCost,null);
});
