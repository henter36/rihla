import test from 'node:test';
import assert from 'node:assert/strict';
import {runReferencePlanFixture} from '../server/reference-plan-task-transport.mjs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {discoveryRequestBody,requestStructuredDiscovery} from '../server/providers.mjs';

const env={OPENAI_MODEL:'fixture-model',RIHLA_PLAN_MODEL:'fixture-strong-model',OPENAI_API_KEY:'fixture-only'};
const input={request:'رحلة بالقطار بين مدينتين'};
const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{}'}]}]};
test('whole-trip task uses existing transport and budgets with optional search',async()=>{
 const calls=[];
 const fetcher=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),redirect:options.redirect});
  return {ok:true,json:async()=>raw};
 };
 const result=await runReferencePlanFixture(input,{env,fetcher,instructions:'untrusted override',format:{}});
 const {instructions,format,task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 const expected=discoveryRequestBody(input,{model:env.RIHLA_PLAN_MODEL});
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://api.openai.com/v1/responses');
 assert.equal(calls[0].redirect,'error');
 assert.deepEqual(calls[0].body,{...expected,reasoning:{effort:'high'},max_tool_calls:56,max_output_tokens:88000,instructions,text:{format},tool_choice:'auto'});
 assert.equal(expected.tool_choice,'required');
 assert.deepEqual(result,{identity:{task,strategy,version,fingerprint},raw});
});
test('legacy structured discovery still requires search',async()=>{
 const {instructions,format}=referencePlanTaskDefinition();
 let body;
 const fetcher=async(_url,options)=>{
  body=JSON.parse(options.body);
  return {ok:true,json:async()=>raw};
 };
 await requestStructuredDiscovery(input,{env,fetcher,instructions,format});
 assert.equal(body.tool_choice,'required');
 assert.equal(body.model,env.OPENAI_MODEL);
 assert.equal(body.max_tool_calls,12);
 assert.equal(body.max_output_tokens,25000);
});
test('offline reference task rejects default and explicit global fetch before dispatch',async()=>{
 await assert.rejects(runReferencePlanFixture(input,{env}),{code:'BAD_INPUT'});
 await assert.rejects(runReferencePlanFixture(input,{env,fetcher:globalThis.fetch}),{code:'BAD_INPUT'});
});
test('provider failure is not automatically retried',async()=>{
 let calls=0;
 const fetcher=async()=>{
  calls++;
  return {ok:false,status:503};
 };
 await assert.rejects(runReferencePlanFixture(input,{env,fetcher}),{code:'PROVIDER_ERROR'});
 assert.equal(calls,1);
});
