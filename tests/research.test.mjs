import test from 'node:test';
import assert from 'node:assert/strict';
import {discover,parseResearch} from '../server/providers.mjs';
const raw={status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url:'https://example.org/agenda'},{url:'https://example.org/agenda'},{url:'http://example.org/unsafe'}]}},{type:'message',content:[{type:'output_text',text:'Example',annotations:[{type:'url_citation',url:'https://example.org/event'}]}]}]};
test('consulted sources are separate from cited evidence and deduplicated',()=>{const r=parseResearch(raw);assert.deepEqual(r.consultedSources,[{url:'https://example.org/agenda'}]);assert.equal(r.sources[0].url,'https://example.org/event');assert.equal(r.status,'research_candidate')});
test('consulted URLs without citations cannot establish evidence',()=>{const copy=structuredClone(raw);copy.output[1].content[0].annotations=[];assert.throws(()=>parseResearch(copy),{code:'UNSOURCED_RESULT'})});
test('reject citations with embedded URL credentials',()=>{const copy=structuredClone(raw);copy.output[1].content[0].annotations[0].url='https://user:password@example.org/event';assert.throws(()=>parseResearch(copy),{code:'UNSOURCED_RESULT'})});
test('live research request includes source trace and bounded tool/output calls',async()=>{const result=await discover({destination:'Girona'},{env:{OPENAI_API_KEY:'test-key',OPENAI_MODEL:'test-model'},fetcher:async(_,opts)=>{const body=JSON.parse(opts.body);assert.equal(body.max_tool_calls,12);assert.equal(body.max_output_tokens,25000);assert.equal(body.store,false);assert.ok(body.instructions.includes('PLACE:'));assert.equal(body.tools[0].search_context_size,'high');assert.deepEqual(body.include,['web_search_call.action.sources']);return new Response(JSON.stringify(raw))}});assert.equal(result.searchCalls,1)});

test('research diagnostics distinguish incomplete output, missing citations and missing search',()=>{
 const variants=[
 [{...raw,status:'incomplete',incomplete_details:{reason:'max_output_tokens'},usage:{output_tokens:25000}},d=>d.status==='incomplete'&&d.reason==='max_output_tokens'&&d.outputTokens===25000],
 [{...raw,output:[raw.output[0],{type:'message',content:[{type:'output_text',text:'uncited'}]}]},d=>d.status==='completed'&&d.citations===0&&d.textParts===1],
 [{...raw,output:[raw.output[1]]},d=>d.completedSearchCalls===0&&d.citations===1]
 ];
 for(const [response,check] of variants)assert.throws(()=>parseResearch(response),e=>e.code==='UNSOURCED_RESULT'&&check(e.diagnostics));
});
test('research refuses content-filtered or refused output even with citations',()=>{
 assert.throws(()=>parseResearch({...raw,incomplete_details:{reason:'content_filter'}}),{code:'UNSOURCED_RESULT'});
 assert.throws(()=>parseResearch({...raw,output:[...raw.output,{type:'message',content:[{type:'refusal',refusal:'no'}]}]}),{code:'UNSOURCED_RESULT'});
});
test('research on gpt-5-mini uses low effort and one request even when token budget exhausted',async()=>{
 let n=0;
 await assert.rejects(discover({destination:'Girona'},{env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'gpt-5-mini'},fetcher:async(_,o)=>{
  n++;const body=JSON.parse(o.body);assert.equal(body.reasoning.effort,'low');assert.equal(body.max_output_tokens,25000);
  return new Response(JSON.stringify({status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output:[]}));
 }}),e=>e.code==='UNSOURCED_RESULT'&&e.diagnostics.reason==='max_output_tokens');
 assert.equal(n,1);
});

test('expanded research profile sets provider request and prompt limits only when explicitly selected',async()=>{
 const profiles=[['discovery',18,35000,'حتى 16 اقتراحًا'],['review',12,18000,'حتى 30 كتلة'],['supplement',10,16000,'حتى 12 اقتراحًا']];
 for(const [profile,tools,tokens,phrase] of profiles){
  await discover({destination:'Synthetic'},{profile,modelBudgetProfile:'expanded_v1',env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'test'},fetcher:async(_,o)=>{
   const b=JSON.parse(o.body);
   assert.equal(b.max_tool_calls,tools);
   assert.equal(b.max_output_tokens,tokens);
   assert.ok(b.instructions.includes(phrase));
   assert.equal(b.store,false);
   return new Response(JSON.stringify(raw));
  }});
 }
 let calls=0;
 await assert.rejects(discover({destination:'Synthetic'},{profile:'booking_contact',modelBudgetProfile:'expanded_v1',env:{OPENAI_API_KEY:'fake',OPENAI_MODEL:'test'},fetcher:async()=>{calls++;return new Response(JSON.stringify(raw))}}),{code:'INVALID_MODEL_BUDGET_OPERATION'});
 assert.equal(calls,0);
});
