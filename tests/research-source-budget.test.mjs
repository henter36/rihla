import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceBudgetForTrip,validateSourceBudget,inspectionDeadlineMs} from '../server/research-source-budget.mjs';
import {newJourneyState,restorePolicyBoundJourneyState,runJourney,journeySummary} from '../server/research-journey.mjs';
import {projectJourneyProgress} from '../server/generation-journey-progress.mjs';
import {inspectSources} from '../server/research-source-inspection.mjs';
import {attributeSourceFields} from '../server/research-source-fields.mjs';
const input={destination:'Synthetic',startDate:'2027-01-01',endDate:'2027-01-03',planning:{zone:'Europe/Madrid'}};
const host='agenda.example.org',hosts=new Set([host]),url=i=>'https://'+host+'/source/'+i;
const card={id:'activity-1',name:'Flower Garden',place:'Garden',kind:'place',sources:Array.from({length:24},(_,i)=>({url:url(i)}))};
test('expanded internal source budget is trip-sensitive and explicitly bounded',()=>{
 assert.equal(sourceBudgetForTrip(input),12);
 assert.equal(sourceBudgetForTrip(input,{expanded:true}),24);
 assert.equal(sourceBudgetForTrip({...input,endDate:'2027-01-10'},{expanded:true}),36);
 assert.equal(sourceBudgetForTrip(input,{sourceRequests:18}),18);
 for(const v of [0,37,NaN,'24'])assert.throws(()=>validateSourceBudget(v),{code:'INVALID_SOURCE_BUDGET'});
});
test('recovery binds the chosen source budget, default remains compatible',()=>{
 const state=newJourneyState(input,[host],Date.now(),24),progress=projectJourneyProgress(state);
 assert.throws(()=>restorePolicyBoundJourneyState(input,[host],null,progress,{}),{code:'STAGE_REQUIRES_REVIEW'});
 const restored=restorePolicyBoundJourneyState(input,[host],null,progress,{},24);
 assert.equal(restored.sourceBudget,24);
 assert.equal(journeySummary(restored).budget.sourceRequests,24);
});
test('expanded inspection consumes attributed pages beyond twelve and retains their evidence',async()=>{
 const fetched=[],saved={input,result:{cards:[card]}};
 const fetchPage=async u=>{
  fetched.push(u);
  const html=u===url(12)?'<h2>Flower Garden</h2><p>Location: Garden</p><p>Hours: 10:00–12:00</p>':'<p>No related evidence</p>';
  return {url:u,html,retrievedAt:'2026-12-08T00:00:00Z'};
 };
 const normal=await inspectSources(saved,{hosts,fetchPage});
 assert.equal(normal.sourceRequests,12);
 assert.equal(attributeSourceFields(saved,normal).activities[0].fields.length,0);
 fetched.length=0;
 const expanded=await inspectSources(saved,{hosts,fetchPage,maxPages:24});
 assert.equal(expanded.sourceRequests,24);
 assert.equal(new Set(fetched).size,24);
 assert.ok(attributeSourceFields(saved,expanded).activities[0].fields.some(f=>f.url===url(12)&&f.field==='openingHours'));
 assert.equal(expanded.canApprove,false);
});
test('journey spends expanded capacity only on remaining attributed sources',async()=>{
 const used=[],state=newJourneyState(input,[host],Date.now(),24);
 const services={
  validate:x=>x,discover:async()=>({}),extract:async()=>({cards:[card]}),
  enrich:async(b,baseline)=>({cards:baseline.cards,supplementalCandidates:[],errors:[]}),
  inspect:async(saved,options)=>{
   const urls=options.onlyUrls??card.sources.map(s=>s.url);
   const pages=urls.slice(0,options.maxPages).map(u=>({url:u,status:'unavailable'}));
   used.push(...pages.map(p=>p.url));
   return {status:'direct_source_inspection',pages,sourceRequests:pages.length};
  },
  reconcile:()=>({discovery:{required:false},activities:[{id:card.id,name:card.name,place:card.place,status:'pending',issues:[]}]}),
  supplement:async()=>{throw new Error('no gap supplement')}
 };
 await runJourney(state,{services,save:()=>{}});
 assert.equal(journeySummary(state).sourceRequests,24);
 assert.equal(new Set(used).size,24);
 await runJourney(state,{services,save:()=>{}});
 assert.equal(used.length,24);
});

test('source inspection shares existing aggregate active time across passes and restart',()=>{
 const primary={status:'completed',startedAt:1000,completedAt:51000};
 const supplement={status:'completed',startedAt:1000000,completedAt:1030000};
 const stages={inspect_primary:primary,inspect_supplement:supplement,'provider:discovery':{status:'completed',startedAt:0,completedAt:999999}};
 assert.equal(inspectionDeadlineMs(12,stages,'inspect_critical'),60000);
 assert.equal(inspectionDeadlineMs(24,stages,'inspect_critical'),100000);
 assert.equal(inspectionDeadlineMs(24,{inspect_primary:primary},'inspect_supplement'),60000);
 const recovered=JSON.parse(JSON.stringify(stages));
 assert.equal(inspectionDeadlineMs(24,recovered,'inspect_critical'),100000);
 recovered.inspect_primary.completedAt=151000;
 assert.equal(inspectionDeadlineMs(24,recovered,'inspect_critical'),0);
 recovered.inspect_primary.completedAt=0;
 assert.equal(inspectionDeadlineMs(24,recovered,'inspect_critical'),0);
});
test('zero remaining inspection time does not contact even an attributed host',async()=>{
 let calls=0;
 const result=await inspectSources({input,result:{cards:[card]}},{hosts,maxPages:24,deadlineMs:0,fetchPage:async()=>{calls++;throw new Error('unexpected')}});
 assert.equal(calls,0);
 assert.equal(result.sourceRequests,0);
 assert.ok(result.skipped.some(x=>x.reason==='REQUEST_BUDGET_EXHAUSTED'));
});
