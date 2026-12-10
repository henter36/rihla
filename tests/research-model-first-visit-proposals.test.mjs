import test from 'node:test';
import assert from 'node:assert/strict';
import {structuredVisitRequest,calibrationRequests,replayStructuredCalibration} from '../server/research-model-first-calibration.mjs';
import {projectModelFirstCheckpoint,validateModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
import {discoverStructured} from '../server/research-model-first-provider.mjs';
import {structuredDiscoveryDefinition,MODEL_FIRST_CALIBRATION_VERSION,MODEL_FIRST_VISIT_VERSION} from '../server/research-model-first-definition.mjs';
const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22',preferences:'family'};
const url='https://example.org/museum',quote='Museum — Venue — daily 09:00–17:00';
const base={name:'Museum',place:'Venue',kind:'place',description:'Collection',quote,date:null,start:'09:00',end:'17:00',priceText:null,bookingUrl:null,scheduleType:'daily',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:null,hoursEvidence:'09:00–17:00',recurrenceEvidence:'daily',durationEvidence:null,exclusionsEvidence:null,sourceUrl:url};
const proposal={visitMode:'self_guided',minutes:75,reason:'Family-paced collection visit'};
function response(card={...base,visitProposal:proposal}){
 const text=JSON.stringify({schemaVersion:2,activities:[card]});
 const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(card.quote)))).length;
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations:[{type:'url_citation',url,start_index:start+1,end_index:start+2}]}]}]};
}
test('structured visit request retains the same model, tools and budgets; M0 remains unchanged',async()=>{
 const options={model:'gpt-5-mini',modelBudgetProfile:'legacy'},C=calibrationRequests(input,options).C;
 const {instructions,text,...unchanged}=structuredVisitRequest(input,options);
 const {instructions:oldInstructions,text:oldText,...prior}=C;
 assert.deepEqual(unchanged,prior);
 assert.equal(text.format.schema.properties.schemaVersion.enum[0],2);
 assert.equal(oldText.format.schema.properties.schemaVersion,undefined);
 assert.notEqual(instructions,oldInstructions);
 let sent;
 const raw=await discoverStructured(input,{env:{OPENAI_API_KEY:'fixture',OPENAI_MODEL:options.model},includeVisitProposals:true,fetcher:async(address,request)=>{
  assert.equal(address,'https://api.openai.com/v1/responses');sent=JSON.parse(request.body);return new Response(JSON.stringify(response()));
 }});
 assert.deepEqual(sent,structuredVisitRequest(input,options));
 assert.equal(raw.status,'completed');
});
test('proposal stays pending independently of duration evidence and survives the checkpoint',()=>{
 const raw=response();
 assert.throws(()=>replayStructuredCalibration(raw,input),{code:'INVALID_EXTRACTION'});
 const checkpoint=projectModelFirstCheckpoint(raw,input);
 const c=checkpoint.cards[0];
 assert.deepEqual(c.modelVisitProposal,{...proposal,status:'pending_eligibility_review'});
 assert.equal(c.calendar.visitMinutes,null);
 assert.equal(c.calendar.fieldEvidence.duration,undefined);
 assert.equal(c.verification,'independent_source_check_pending');
 assert.deepEqual(validateModelFirstCheckpoint(JSON.parse(JSON.stringify(checkpoint)),input).cards[0].modelVisitProposal,c.modelVisitProposal);
});
test('missing or unusable estimate does not lose the cited candidate',()=>{
 for(const visitProposal of [null,{...proposal,minutes:0},{...proposal,visitMode:'requires_verified_duration'},{...proposal,visitMode:'unknown'},{...proposal,reason:''}]){
  const c=projectModelFirstCheckpoint(response({...base,visitProposal}),input).cards[0];
  assert.equal(c.modelVisitProposal,undefined);assert.equal(c.calendar.visitMinutes,null);
 }
});
test('event and fixed duration are not invented from a proposal',()=>{
 const card={...base,kind:'event',scheduleType:'fixed',date:'2026-12-22',end:null,visitProposal:proposal};
 const c=projectModelFirstCheckpoint(response(card),input).cards[0];
 assert.equal(c.modelVisitProposal,undefined);assert.equal(c.calendar.visitMinutes,null);
});

test('versioned instructions and schema have stable distinct fingerprints and independent request copies',()=>{
 const one=structuredDiscoveryDefinition(MODEL_FIRST_CALIBRATION_VERSION),two=structuredDiscoveryDefinition(MODEL_FIRST_VISIT_VERSION);
 assert.match(one.fingerprint,/^[a-f0-9]{64}$/);
 assert.notEqual(one.fingerprint,two.fingerprint);
 assert.deepEqual(structuredDiscoveryDefinition(2),two);
 const request=structuredVisitRequest(input,{model:'fixture'});
 assert.equal(request.instructions,two.instructions);assert.deepEqual(request.text.format,two.format);
 two.format.schema.properties.schemaVersion.enum[0]=99;
 assert.equal(structuredDiscoveryDefinition(2).format.schema.properties.schemaVersion.enum[0],2);
 assert.throws(()=>structuredDiscoveryDefinition(4),{code:'MODEL_FIRST_VERSION_UNSUPPORTED'});
});
