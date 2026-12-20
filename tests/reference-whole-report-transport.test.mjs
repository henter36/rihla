import {openUsageLedger} from '../server/provider-usage.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createWholeReferenceOperatorServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotCase,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {SECOND_RUN} from '../server/reference-whole-pilot-selection.mjs';
import {rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';

// Both labels are simulated. No credentials, provider enablement or live data.
function record(env,transport){
 const {plan,requestFingerprint,approvedRunId:runId}=wholePilotPreflight(env);
 const claim={runId,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,
  requestFingerprint,transport,status:'started',providerExecution:'unknown'};
 const measured=wholeReferencePilotReport(response(rawPlan()),{env});
 const report={...claim,...measured,status:'reported',providerExecution:'response_returned'};
 const files=[[runId+'.claim.json',claim],[runId+'.json',report]].map(([name,value])=>
  [join(env.RIHLA_REFERENCE_PILOT_DIR,name),JSON.stringify(value)]);
 for(const [path,text] of files)writeFileSync(path,text,{flag:'wx',mode:0o600});
 return ()=>{for(const [path,text] of files)assert.equal(readFileSync(path,'utf8'),text)};
}

async function inspect(env,injected,matches){
 const options=injected?{ledger:openUsageLedger(join(env.RIHLA_REFERENCE_PILOT_DIR,'usage.sqlite')),fetcher:()=>assert.fail('unexpected dispatch')}:{};
 const host=createWholeReferenceOperatorServer({env,...options});
 try{
  const base=await host.listen(),[owner]=host.accounts;
  const input=wholeReferencePilotCase(env).input;
  async function request(path,body){
   const headers={Authorization:'Bearer '+owner.token,'Content-Type':'application/json'};
   const res=await fetch(base+path,{headers,...(body?{method:'POST',body:JSON.stringify(body)}:{})});
   assert.equal(res.status,200);
   return res.json();
  }
  const status=await request('/itineraries/jobs/'+input.requestId);
  assert.equal(status.status,matches?'draft_ready':'unavailable');
  assert.deepEqual(await request('/itineraries/jobs',input),status);
  if(!matches)assert.deepEqual(status,{requestId:input.requestId,status:'unavailable'});
  const count=matches?1:0;
  assert.deepEqual(host.inspectOwner(owner.id),{attempts:count,drafts:count,trips:0});
 }finally{await host.close();options.ledger?.close()}
}

for(const transport of ['injected_test','configured_provider']){
 test('operator report isolation across restarts: '+transport,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'rihla-report-transport-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const env={RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_WHOLE_PILOT_RUN:SECOND_RUN,
   RIHLA_PLAN_MODEL:'gpt-6.2-sol',RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1'};
  const unchanged=record(env,transport);
  const injected=transport==='injected_test';
  await inspect(env,!injected,false);
  await inspect(env,injected,true);
  await inspect(env,!injected,false);
  unchanged();
 });
}
