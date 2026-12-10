import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {createMeteredV3Discovery} from '../server/research-model-first-pilot.mjs';

const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22',preferences:'culture'};
const env={OPENAI_API_KEY:'synthetic-only',OPENAI_MODEL:'gpt-5-mini',RIHLA_OPENAI_DAILY_LIMIT:'1'};
function withLedger(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-v3-meter-'));
 const ledger=openUsageLedger(join(dir,'usage.sqlite'));
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 return ledger;
}
test('V3 pilot cannot be constructed without explicit metering and transport',()=>{
 assert.throws(()=>createMeteredV3Discovery(),/V3_PILOT_METERED_TRANSPORT_REQUIRED/);
 assert.throws(()=>createMeteredV3Discovery({fetcher:async()=>new Response()}),/V3_PILOT_METERED_TRANSPORT_REQUIRED/);
});
test('V3 discovery uses the real usage ledger even with an injected transport',async t=>{
 const ledger=withLedger(t);
 let calls=0;
 const discover=createMeteredV3Discovery({ledger,fetcher:async(url,request)=>{
  calls++;
  assert.equal(url,'https://api.openai.com/v1/responses');
  assert.equal(request.method,'POST');
  assert.equal(request.redirect,'error');
  const body=JSON.parse(request.body);
  assert.equal(body.text.format.name,'rihla_model_first_schedule_v3');
  assert.equal(body.store,false);
  assert.equal(ledger.status(env).providers.find(p=>p.provider==='openai').attempts,1);
  return new Response(JSON.stringify({status:'completed',output:[{type:'web_search_call'}],usage:{input_tokens:100,output_tokens:25,input_tokens_details:{cached_tokens:0}}}));
 }});
 await assert.rejects(discover(input,{env:{...env,RIHLA_OPENAI_DAILY_LIMIT:'0'}}),{code:'PROVIDER_DAILY_LIMIT_DISABLED'});
 assert.equal(calls,0);
 await discover(input,{env});
 await assert.rejects(discover(input,{env}),{code:'PROVIDER_DAILY_LIMIT_REACHED'});
 assert.equal(calls,1);
 const report=ledger.status(env).providers.find(p=>p.provider==='openai');
 assert.equal(report.attempts,1);
 assert.equal(report.reportedUsage[0].inputTokens,100);
 assert.equal(report.reportedUsage[0].outputTokens,25);
 assert.equal(report.reportedUsage[0].reportedSearchCalls,1);
 assert.equal(report.reportedUsage[0].estimatedReportedUsageUsd,null);
});
test('ambiguous V3 transport failure consumes the attempt without retry',async t=>{
 const ledger=withLedger(t);
 let calls=0;
 const discover=createMeteredV3Discovery({ledger,fetcher:async()=>{calls++;throw new Error('interrupted')}});
 await assert.rejects(discover(input,{env}),{code:'PROVIDER_UNAVAILABLE'});
 await assert.rejects(discover(input,{env}),{code:'PROVIDER_DAILY_LIMIT_REACHED'});
 assert.equal(calls,1);
 const report=ledger.status(env).providers.find(p=>p.provider==='openai');
 assert.equal(report.reportedUsage[0].failed,1);
});
