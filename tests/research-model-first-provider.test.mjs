import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverStructured} from '../server/research-model-first-provider.mjs';
import {calibrationRequests} from '../server/research-model-first-calibration.mjs';
const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22',preferences:'family'};
const env={OPENAI_API_KEY:'test-key',OPENAI_MODEL:'gpt-5-mini'};
test('structured provider sends the exact calibration request via existing discovery transport',async()=>{
 for(const modelBudgetProfile of ['legacy','expanded_v1']){
  const expected=calibrationRequests(input,{model:env.OPENAI_MODEL,modelBudgetProfile}).C;
  const mock={status:'completed',output:[],usage:{input_tokens:100,output_tokens:25}};
  let calls=0;
  const result=await discoverStructured(input,{env,modelBudgetProfile,fetcher:async(url,options)=>{
   calls++;
   assert.equal(url,'https://api.openai.com/v1/responses');
   assert.equal(options.method,'POST');
   assert.equal(options.redirect,'error');
   assert.equal(options.headers.Authorization,'Bearer test-key');
   assert.deepEqual(JSON.parse(options.body),expected);
   return new Response(JSON.stringify(mock));
  }});
  assert.equal(calls,1);
  assert.deepEqual(result,mock);
 }
});
test('structured discovery never retries rejected or interrupted transport',async()=>{
 for(const [fetcher,code] of [[async()=>new Response('',{status:400}),'PROVIDER_ERROR'],[async()=>{throw new Error('interrupted')},'PROVIDER_UNAVAILABLE']]){
  let calls=0;
  await assert.rejects(discoverStructured(input,{env,fetcher:async()=>{calls++;return fetcher()}}),{code});
  assert.equal(calls,1);
 }
});
test('structured transport respects disabled real provider quota before networking',async()=>{
 // With the real fetch identity the shared meter rejects zero quota before
 // transport; this test cannot submit a live request.
 await assert.rejects(discoverStructured(input,{env:{...env,RIHLA_OPENAI_DAILY_LIMIT:'0'}}),{code:'PROVIDER_DAILY_LIMIT_DISABLED'});
});
test('missing configuration and unsupported profile fail without transport',async()=>{
 let calls=0;const fetcher=async()=>{calls++;throw new Error('unexpected network')};
 await assert.rejects(discoverStructured(input,{env:{},fetcher}),{code:'NOT_CONFIGURED'});
 await assert.rejects(discoverStructured(input,{env,fetcher,profile:'review'}),{code:'BAD_INPUT'});
 assert.equal(calls,0);
});
