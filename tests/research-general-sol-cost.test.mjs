import test from 'node:test';
import assert from 'node:assert/strict';
import {summarizeSolCost} from '../scripts/research-general-sol-cost.mjs';

const model='gpt-6.2-sol';
const body={model,input:'private synthetic request',tools:[{type:'web_search'}]};
function raw({input=10000,cached=1000,write=2000,output=500,search=2,split}={}){
 return {model,service_tier:'default',usage:{input_tokens:input,output_tokens:output,
  input_tokens_details:{cached_tokens:cached,...(write===null?{}:{cache_write_tokens:write}),
   ...(split===undefined?{}:{cache_write_tokens_details:split})},output_tokens_details:{reasoning_tokens:100}},
  output:[...Array.from({length:search},()=>({type:'web_search_call'})),{type:'message'}]};
}
test('published short Standard rates replace input write cost; output includes reasoning and visible search',()=>{
 const response=raw(),before=structuredClone(response);
 const cost=summarizeSolCost(body,response);
 assert.equal(cost.status,'estimated');assert.equal(cost.context,'short');
 assert.equal(cost.cacheWriteTokens,2000);assert.equal(cost.cacheWrite30mTokens,2000);
 assert.equal(cost.cacheWrite12hTokens,0);assert.equal(cost.outputTokens,500);
 assert.equal(cost.estimatedUsd,0.0441);assert.equal(cost.minUsd,cost.maxUsd);
 assert.equal(cost.notInvoice,true);assert.equal(cost.serviceTierBasis,'reported_standard');
 assert.deepEqual(response,before);
 assert.doesNotMatch(JSON.stringify(cost),/private synthetic request/);
});
test('the 272000 input threshold includes cached tokens and applies long rates to the entire request',()=>{
 const short=summarizeSolCost(body,raw({input:272000,cached:1000,write:2000,output:500,search:0}));
 const long=summarizeSolCost(body,raw({input:272001,cached:1000,write:2000,output:500,search:0}));
 assert.equal(short.context,'short');assert.equal(short.estimatedUsd,0.5481);
 assert.equal(long.context,'long');assert.equal(long.estimatedUsd,1.093704);
});
test('missing cache write count yields a range, not an assumed zero or an invoice',()=>{
 const cost=summarizeSolCost(body,raw({write:null}));
 assert.equal(cost.status,'range');assert.equal(cost.cacheWriteTokens,null);
 assert.equal(cost.cacheWrite30mTokens,null);assert.equal(cost.estimatedUsd,null);
 assert.equal(cost.minUsd,0.0431);assert.equal(cost.maxUsd,0.0476);
 const zero=summarizeSolCost(body,raw({write:0}));
 assert.equal(zero.status,'estimated');assert.equal(zero.estimatedUsd,cost.minUsd);
});
test('split lifetimes use each write rate once and 12-hour request lifetime works without split',()=>{
 const cost=summarizeSolCost(body,raw({write:2000,split:{ttl_30m_tokens:1000,ttl_12h_tokens:1000}}));
 assert.equal(cost.estimatedUsd,0.0466);
 assert.equal(cost.cacheWrite12hTokens,1000);assert.equal(cost.cacheWrite30mTokens,1000);
 const other=summarizeSolCost({...body,prompt_cache_options:{ttl:'12h'}},raw());
 assert.equal(other.estimatedUsd,0.0491);assert.equal(other.cacheWrite12hTokens,2000);
});
test('invalid, conflicting and missing reported metrics are not priced',()=>{
 const cases=[raw({cached:10001}),raw({write:9001}),raw({write:-1}),raw({write:1.5}),
  raw({split:{ttl_30m_tokens:2000,ttl_12h_tokens:1}}),raw({split:{ttl_30m_tokens:2000}}),
  {...raw(),usage:null},{...raw(),output:null},raw({cached:null}),raw({output:null})];
 for(const response of cases){
  const cost=summarizeSolCost(body,response);
  assert.equal(cost.estimatedUsd,null);assert.equal(cost.minUsd,null);assert.equal(cost.maxUsd,null);
 }
});
test('unsupported model, fast or background pricing and unrecognized cache configurations are not guessed',()=>{
 assert.equal(summarizeSolCost({...body,model:'other'},raw()).status,'unsupported_model');
 assert.equal(summarizeSolCost(body,{...raw(),model:'other'}).status,'unsupported_model');
 assert.equal(summarizeSolCost(body,{...raw(),service_tier:'fast'}).status,'unsupported_pricing_context');
 assert.equal(summarizeSolCost({...body,background:true},raw()).status,'unsupported_pricing_context');
 assert.equal(summarizeSolCost({...body,tools:[{type:'file_search'}]},raw()).status,'unsupported_pricing_context');
 assert.equal(summarizeSolCost({...body,input:[]},raw()).status,'cache_usage_unavailable');
 const unknownTier=summarizeSolCost(body,{...raw(),service_tier:undefined});
 assert.equal(unknownTier.serviceTierBasis,'assumed_standard');
});
test('a lost original or synthetic test is never priced as a real charge',()=>{
 assert.equal(summarizeSolCost(body,null).status,'response_unavailable');
 assert.equal(summarizeSolCost(body,raw(),{synthetic:true}).status,'synthetic_not_billed');
 assert.equal(summarizeSolCost(body,raw(),{synthetic:true}).estimatedUsd,null);
});
