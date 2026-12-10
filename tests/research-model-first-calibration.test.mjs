import test from 'node:test';
import assert from 'node:assert/strict';
import {discover} from '../server/providers.mjs';
import {calibrationRequests,replayStructuredCalibration} from '../server/research-model-first-calibration.mjs';

const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22'};
const quote='جلسة ثقافية — Venue A — 2026-12-22 10:00–11:00';
const url='https://example.org/event';
const activity={name:'جلسة ثقافية',place:'Venue A',kind:'event',description:'Synthetic session',quote,date:'2026-12-22',start:'10:00',end:'11:00',priceText:null,bookingUrl:null,scheduleType:'fixed',dateFrom:null,dateTo:null,weekdays:[],excludedDates:[],visitMinutes:null,dateEvidence:'2026-12-22',hoursEvidence:'10:00–11:00',recurrenceEvidence:null,durationEvidence:null,exclusionsEvidence:null,sourceUrl:url};
function response(cards=[activity],citationUrl=url){
 const text=JSON.stringify({activities:cards});
 const start=Array.from(text.slice(0,text.indexOf(JSON.stringify(quote)))).length;
 const annotations=[{type:'url_citation',url:citationUrl,start_index:start+1,end_index:start+2}];
 return {status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url}]}},{type:'message',content:[{type:'output_text',text,annotations}]}]};
}
test('A is the real discovery request; B/C preserve tools, model, context and ceilings',async()=>{
 for(const profile of ['legacy','expanded_v1']){
  const {A,B,C}=calibrationRequests(input,{model:'gpt-5-mini',modelBudgetProfile:profile});
  let observed;
  await discover(input,{env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'gpt-5-mini'},modelBudgetProfile:profile,fetcher:async(address,options)=>{
   assert.equal(address,'https://api.openai.com/v1/responses');
   observed=JSON.parse(options.body);
   return new Response(JSON.stringify(response()));
  }});
  assert.deepEqual(observed,A);
  const {instructions:legacy,...a}=A;
  const {instructions:natural,...b}=B;
  const {instructions:structured,text,...c}=C;
  assert.deepEqual(a,b);assert.deepEqual(b,c);
  assert.notEqual(legacy,natural);assert.notEqual(natural,structured);
  assert.equal(text.format.strict,true);assert.equal(text.format.type,'json_schema');
 }
});
test('structured replay reuses normalization and preserves pending independent verification',()=>{
 const result=replayStructuredCalibration(response(),input);
 assert.equal(result.generatedCandidates,1);assert.equal(result.attributedCandidates,1);
 assert.equal(result.cards.length,1);assert.equal(result.cards[0].status,'cited_candidate');
 assert.equal(result.cards[0].verification,'independent_source_check_pending');
 assert.equal(result.cards[0].date,'2026-12-22');assert.equal(result.cards[0].start,'10:00');
 assert.equal(result.usage,null);
});
test('unrelated citation does not support a card',()=>{
 const result=replayStructuredCalibration(response([activity],'https://example.org/other'),input);
 assert.equal(result.cards.length,0);assert.equal(result.attributedCandidates,0);
 assert.deepEqual(result.rejections,[{index:0,reason:'EVIDENCE_BLOCK_MISSING'}]);
});
test('malformed structured result fails and does not fall back to numbered parsing',()=>{
 assert.throws(()=>replayStructuredCalibration(response([{...activity,unexpected:true}]),input),{code:'INVALID_EXTRACTION'});
 assert.throws(()=>replayStructuredCalibration({...response(),status:'incomplete'},input),{code:'UNSOURCED_RESULT'});
});
test('original request is never fabricated; all arms carry the same context',()=>{
 const request='رحلة عائلية إلى خيرونا';
 const {A,B,C}=calibrationRequests({...input,destination:'Girona'},{model:'fixture-model',naturalRequest:request});
 assert.equal(A.input,B.input);assert.equal(B.input,C.input);
 assert.equal(JSON.parse(A.input).naturalRequest,request);
 assert.deepEqual(JSON.parse(calibrationRequests(input,{model:'fixture-model'}).A.input),input);
});
