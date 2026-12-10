import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverStructured} from '../server/research-model-first-provider.mjs';
import {structuredScheduleRequest,structuredVisitRequest} from '../server/research-model-first-calibration.mjs';
import {structuredDiscoveryDefinition,structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
import {projectModelFirstCheckpoint,validateModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
import {projectJourneyProgress,restoreJourneyProgress} from '../server/generation-journey-progress.mjs';
const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-23',preferences:'family'};
const url='https://example.org/museum',quote='Museum — Venue — daily 09:00–17:00';
const base={name:'Museum',place:'Venue',kind:'place',description:'Collection',quote,date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:null,exclusionsEvidence:null,sourceUrl:url,visitProposal:null};
const definition=structuredDiscoveryIdentity(3);
const slot={date:'2026-12-23',start:840};
function response(proposal,citation=url){
 const text=JSON.stringify({schemaVersion:3,activities:[{...base,scheduleProposal:proposal}]});
 const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url:citation,start_index:start+1,end_index:start+2}]}]}]};
}
const checkpoint=(proposal,citation)=>projectModelFirstCheckpoint(response(proposal,citation),input,{modelFirstDefinition:definition});
test('V3 is a separately versioned offline request with unchanged tool/model budget',()=>{
 const {instructions,text,...current}=structuredScheduleRequest(input,{model:'fixture'}),{instructions:prior,text:old,...legacy}=structuredVisitRequest(input,{model:'fixture'});
 assert.deepEqual(current,legacy);
 assert.equal(text.format.schema.properties.schemaVersion.enum[0],3);
 assert.equal(old.format.schema.properties.schemaVersion.enum[0],2);
 assert.notEqual(instructions,prior);
 assert.notEqual(definition.fingerprint,structuredDiscoveryDefinition(2).fingerprint);
});
test('V3 associates timing only with the cited surviving candidate, without changing source fields',()=>{
 const value=checkpoint(slot);
 assert.deepEqual(value.modelScheduleHints,[{candidateId:'activity-1',...slot}]);
 assert.equal(value.cards[0].calendar.visitMinutes,null);
 assert.equal(value.cards[0].start,null);
 assert.equal(value.cards[0].calendar.openingStart,'09:00');
 assert.deepEqual(checkpoint(slot,'https://example.org/unrelated').modelScheduleHints,[]);
 assert.throws(()=>projectModelFirstCheckpoint(response(slot),input,{modelFirstDefinition:structuredDiscoveryIdentity(2)}),{code:'INVALID_EXTRACTION'});
});
test('invalid or absent timing hints do not drop the cited candidate',()=>{
 for(const proposal of [null,{date:'2026-12-24',start:840},{date:'2026-02-30',start:840},{date:slot.date,start:-1},{date:slot.date,start:1440}]){
  const value=checkpoint(proposal);
  assert.equal(value.cards.length,1);
  assert.deepEqual(value.modelScheduleHints,[]);
 }
});
test('durable V3 checkpoint validates identity, date, minutes and duplicate hints',()=>{
 const value=checkpoint(slot),options={modelFirstDefinition:definition};
 assert.deepEqual(validateModelFirstCheckpoint(JSON.parse(JSON.stringify(value)),input,options).modelScheduleHints,value.modelScheduleHints);
 for(const hints of [undefined,[{candidateId:'unknown',...slot}],[{candidateId:'activity-1',...slot,start:1440}],[{candidateId:'activity-1',...slot,extra:'raw'}],[...value.modelScheduleHints,...value.modelScheduleHints]]){
  assert.throws(()=>validateModelFirstCheckpoint({...value,modelScheduleHints:hints},input,options),{code:'INVALID_DISCOVERY_CHECKPOINT'});
 }
 const progress=projectJourneyProgress({version:1,status:'running',createdAt:1,stages:{'provider:discovery':{status:'completed',startedAt:1,completedAt:2,modelFirstDefinition:definition}}});
 const recovered=restoreJourneyProgress(progress,{'provider:discovery':value});
 assert.deepEqual(recovered.stages['provider:discovery'].value.modelScheduleHints,value.modelScheduleHints);
 assert.deepEqual(recovered.stages['provider:discovery'].modelFirstDefinition,definition);
});

test('V3 transport uses the exact bound definition, preserves tool budget and projects a cited result',async()=>{
 const env={OPENAI_API_KEY:'fixture',OPENAI_MODEL:'fixture'};
 const context={...input,planningAvailability:[{date:slot.date,intervals:[{start:600,end:900}]}]};
 let sent,calls=0;
 const raw=await discoverStructured(context,{env,modelFirstDefinition:definition,fetcher:async(address,request)=>{
  calls++;assert.equal(address,'https://api.openai.com/v1/responses');sent=JSON.parse(request.body);return new Response(JSON.stringify(response(slot)));
 }});
 assert.equal(calls,1);assert.deepEqual(sent,structuredScheduleRequest(context,{model:'fixture'}));
 assert.deepEqual(projectModelFirstCheckpoint(raw,input,{modelFirstDefinition:definition}).modelScheduleHints,[{candidateId:'activity-1',...slot}]);
});
test('V3 transport rejects conflicting or corrupted definition before any call, without implicit fallback',async()=>{
 const env={OPENAI_API_KEY:'fixture',OPENAI_MODEL:'fixture'};let calls=0;
 const fetcher=async()=>{calls++;throw new Error('unexpected provider')};
 await assert.rejects(discoverStructured(input,{env,modelFirstDefinition:definition,includeVisitProposals:true,fetcher}),{code:'BAD_INPUT'});
 await assert.rejects(discoverStructured(input,{env,modelFirstDefinition:{...definition,fingerprint:'0'.repeat(64)},fetcher}),{code:'STAGE_REQUIRES_REVIEW'});
 await assert.rejects(discoverStructured(input,{env,modelFirstDefinition:definition}),{code:'BAD_INPUT'});
 assert.equal(calls,0);
});
