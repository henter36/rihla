import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDiscoveryCheckpoint,researchActivities} from '../server/research-plan.mjs';
import {unifiedResearch,reconcileEvidence} from '../server/research-unified.mjs';
import {inspectSources} from '../server/research-source-inspection.mjs';
import {assertRecoveredInspection} from '../server/generation-recovery-evidence.mjs';
import {enrichResearch} from '../server/research-enrich.mjs';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
const modelBudgetProfile='expanded_v1',host='example.org',hosts=new Set([host]);
const input={destination:'Synthetic',startDate:'2027-01-02',endDate:'2027-01-04',preferences:'family',planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200}};
const offline={env:{},fetcher:async()=>{throw new Error('network forbidden')}};
function report(entries){
 let text='';const annotations=[];
 for(const [i,n] of entries.entries()){
  const block=(i+1)+') Garden '+n+' — Venue '+n+' — PLACE: UNKNOWN\nالمدة: 45 دقيقة\nSRC';
  const pos=Array.from(text+block.slice(0,-3)).length;
  annotations.push({url:'https://'+host+'/'+n,start_index:pos,end_index:pos+3});
  text+=block+'\n\n';
 }
 return {status:'research_candidate',text,citationParts:[{text,annotations}]};
}
test('expanded primary candidates survive local extraction and durable checkpoint without replay',async()=>{
 const raw=report(Array.from({length:16},(_,i)=>i+1));
 const legacy=projectDiscoveryCheckpoint(raw,input),expanded=projectDiscoveryCheckpoint(raw,input,{modelBudgetProfile});
 assert.equal(legacy.cards.length,12);assert.equal(expanded.cards.length,16);
 const local=await researchActivities(input,{...offline,modelBudgetProfile,localOnly:true,reuseReport:raw});
 const replay=await researchActivities(input,{...offline,modelBudgetProfile,localOnly:true,reuseReport:expanded});
 assert.deepEqual(local.cards,replay.cards);
 await assert.rejects(researchActivities(input,{...offline,localOnly:true,reuseReport:expanded}),{code:'INVALID_DISCOVERY_CHECKPOINT'});
 const enriched=await enrichResearch(input,local,{...offline,modelBudgetProfile,allowSupplement:false,discoverer:async(b)=>{assert.equal(b.candidates.length,16);return {status:'research_candidate',citationParts:[]}}});
 assert.equal(enriched.cards.length,16);
});
test('expanded supplement deduplicates before cap and preserves all 28 through direct inspection and reconciliation',async()=>{
 const baseline=projectDiscoveryCheckpoint(report(Array.from({length:16},(_,i)=>i+1)),input,{modelBudgetProfile}).cards;
 const saved={input,modelBudgetProfile,result:{cards:baseline,supplementalCandidates:[]}};
 const empty={status:'direct_source_inspection',pages:[]};
 const raw=report([1,2,3,4,...Array.from({length:12},(_,i)=>17+i)]);
 const checkpoint=projectDiscoveryCheckpoint(raw,input,{modelBudgetProfile,allowEmpty:true});
 const run=async reuse=>unifiedResearch(saved,empty,{...offline,supplement:true,discoverer:async()=>reuse});
 const fresh=await run(raw),replay=await run(checkpoint);
 assert.equal(fresh.supplementAttempt.status,'completed');assert.equal(fresh.supplementalCandidates.length,12);
 assert.deepEqual(fresh.supplementalCandidates,replay.supplementalCandidates);
 const all={...saved,result:{...saved.result,supplementalCandidates:fresh.supplementalCandidates}};
 const inspection=await inspectSources(all,{hosts,maxPages:36,fetchPage:async url=>({url,html:'<p>no evidence</p>',retrievedAt:'2026-12-08T00:00:00Z'})});
 assert.equal(inspection.sourceRequests,28);
 assertRecoveredInspection(inspection,all,{hosts,maxPages:36});
 const reconciled=reconcileEvidence(all,inspection);
 assert.equal(reconciled.activities.length,28);assert.equal(reconciled.canApprove,false);
 const normalized=normalizeGeneration({destination:input.destination,startDate:input.startDate,endDate:input.endDate,planning:input.planning,requestId:'11111111-1111-4111-8111-111111111111',consent:true,fixedAppointments:[]},{now:Date.parse('2027-01-01T00:00:00Z')});
 assert.throws(()=>assembleItinerary(normalized,reconciled),{code:'GENERATION_EVIDENCE_INVALID'});
 assert.equal(assembleItinerary(normalized,reconciled,{modelBudgetProfile}).withheld.length,28);
});
