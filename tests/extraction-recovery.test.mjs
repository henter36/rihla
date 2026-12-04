import test from 'node:test';
import assert from 'node:assert/strict';
import {researchActivities} from '../server/research-plan.mjs';
const input={destination:'Girona',startDate:'2027-01-01',endDate:'2027-01-02',preferences:'family'};
const q='Festival Local at Centre Civic 2027-01-01 10:00 11:00';
const report={status:'research_candidate',text:q,sources:[{url:'https://example.org/agenda'}],citationParts:[{text:q,annotations:[{type:'url_citation',url:'https://example.org/agenda',start_index:0,end_index:q.length}]}]};
const env={OPENAI_API_KEY:'fake',OPENAI_MODEL:'gpt-5-mini'};
const success={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"activities":[]}'}]}],usage:{output_tokens:100}};
const incomplete={status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[],usage:{output_tokens:10000}};
const call=(fetcher)=>researchActivities(input,{env,reuseReport:report,fetcher});
test('token-limit recovery retries extraction only, with bounded budget and low reasoning',async()=>{
 const calls=[];const r=await call(async(_,o)=>{const b=JSON.parse(o.body);calls.push(b);return new Response(JSON.stringify(calls.length===1?incomplete:success))});
 assert.deepEqual(calls.map(x=>x.max_output_tokens),[10000,20000]);assert.ok(calls.every(x=>!x.tools&&x.reasoning.effort==='low'));assert.equal(r.usage.extractionAttempts.length,2);
});
test('second incomplete response exposes safe diagnostics, no third request',async()=>{
 let n=0;await assert.rejects(call(async()=>{n++;return new Response(JSON.stringify(incomplete))}),e=>e.code==='EXTRACTION_INCOMPLETE'&&e.message.includes('reason=max_output_tokens')&&e.message.includes('limit=20000'));assert.equal(n,2);
});
test('content filtering and refusal never retry',async()=>{
 for(const raw of [{...incomplete,incomplete_details:{reason:'content_filter'}},{status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'no'}]}]}]){let n=0;await assert.rejects(call(async()=>{n++;return new Response(JSON.stringify(raw))}),{code:'EXTRACTION_REFUSED'});assert.equal(n,1)}
});
test('HTTP errors do not trigger extraction retries',async()=>{let n=0;await assert.rejects(call(async()=>{n++;return new Response('{}',{status:429})}),{code:'EXTRACTION_ERROR'});assert.equal(n,1)});
test('research checkpoint hook runs before failed extraction',async()=>{
 let saved=false,n=0;await assert.rejects(researchActivities(input,{env,onResearch:r=>{saved=r.status==='research_candidate'},fetcher:async()=>{n++;if(n===1)return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call',status:'completed'},{type:'message',content:[{type:'output_text',text:q,annotations:report.citationParts[0].annotations}]}]}));assert.equal(saved,true);return new Response('{}',{status:429})}}),{code:'EXTRACTION_ERROR'});assert.equal(n,2);
});
