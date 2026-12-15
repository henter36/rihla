import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {flexiblePilotBudgetQuote,flexiblePilotRequestPlan,reserveFlexiblePilotBudget} from '../server/flexible-pilot-admission.mjs';
import {requestReferencePlanFixture} from '../server/providers.mjs';
import {flexiblePlanTaskDefinition} from '../server/flexible-plan-task-definition.mjs';
const env={RIHLA_PLAN_MODEL:'fixture-pinned-model',OPENAI_API_KEY:'not-a-real-key',RIHLA_OPENAI_DAILY_LIMIT:'1'};
function rateCard(){
 const p=flexiblePilotRequestPlan(env);
 return {model:env.RIHLA_PLAN_MODEL,serviceTier:'default',requestFingerprint:p.requestFingerprint,
  inputBoundKind:'aggregate_billable_input_including_search',billingBoundRef:'fixture-provider-bound',
  pricingRef:'fixture-rates-not-actual',reviewRef:'fixture-review',maxBillableInputTokens:200000,
  maxBillableOutputTokens:88000,maxBillableSearchCalls:56,worstInputMicrosPerMillion:5000000,
  outputMicrosPerMillion:15000000,searchMicrosPerCall:10000,additionalMicros:100000};
}
test('fixed public-case request uses the same body as the fixture adapter, with explicit tier',async()=>{
 const p=flexiblePilotRequestPlan(env);
 const {instructions,format}=flexiblePlanTaskDefinition(2);
 const {service_tier,...body}=p.body;
 assert.equal(service_tier,'default');
 let count=0;
 await requestReferencePlanFixture(JSON.parse(body.input),{env,instructions,format,tripDays:null,
  fetcher:async(_url,options)=>{count++;assert.deepEqual(JSON.parse(options.body),body);return {ok:true,json:async()=>({})}}});
 assert.equal(count,1);
 assert.equal(body.max_tool_calls,56);
 assert.equal(body.max_output_tokens,88000);
 assert.equal(body.store,false);
 assert.ok(!JSON.stringify(p).includes(env.OPENAI_API_KEY));
 assert.ok(!JSON.stringify(p).includes('authorizationRef'));
 assert.equal(p.networkExecuted,false);
});
test('missing total-input or pricing bound, stale request identity or invalid limits block the quote',()=>{
 const c=rateCard();
 assert.throws(()=>flexiblePilotBudgetQuote(env,undefined),{code:'PILOT_BILLING_BOUND_REQUIRED'});
 assert.throws(()=>flexiblePilotBudgetQuote(env,{...c,inputBoundKind:'context_window_only'}),{code:'PILOT_BILLING_BOUND_REQUIRED'});
 assert.throws(()=>flexiblePilotBudgetQuote(env,{...c,requestFingerprint:'stale'}),{code:'PILOT_BILLING_BOUND_REQUIRED'});
 assert.throws(()=>flexiblePilotBudgetQuote(env,{...c,maxBillableSearchCalls:55}),{code:'PILOT_BILLING_BOUND_INVALID'});
 assert.throws(()=>flexiblePilotBudgetQuote(env,{...c,additionalMicros:undefined}),{code:'PILOT_BILLING_BOUND_INVALID'});
 assert.throws(()=>flexiblePilotBudgetQuote(env,{...c,maxBillableInputTokens:0}),{code:'PILOT_BILLING_BOUND_INVALID'});
});
test('quote reserves full input, output, searches and other charges, rounding upward in integer micros',()=>{
 const q=flexiblePilotBudgetQuote(env,rateCard());
 assert.deepEqual(q.componentsMicros,{input:1000000,output:1320000,search:560000,other:100000});
 assert.equal(q.reservedMicros,2980000);
 assert.equal(q.providerInvoiceGuaranteed,false);
 assert.equal(q.dispatchEnabled,false);
 const c={...rateCard(),maxBillableInputTokens:1,worstInputMicrosPerMillion:1};
 assert.equal(flexiblePilotBudgetQuote(env,c).componentsMicros.input,1);
 assert.notEqual(q.quoteFingerprint,flexiblePilotBudgetQuote(env,{...rateCard(),additionalMicros:100001}).quoteFingerprint);
});
test('reservation refuses absent approval, stale quote or insufficient amount and is exclusive after restart',t=>{
 const directory=mkdtempSync(join(tmpdir(),'rihla-pilot-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const card=rateCard(),quote=flexiblePilotBudgetQuote(env,card);
 const approval={approvedMicros:quote.reservedMicros,quoteFingerprint:quote.quoteFingerprint,
  ownerRef:'fixture-owner-approval',webReviewRef:'fixture-web-review'};
 const args={directory,env,rateCard:card,approval};
 for(const invalid of [{...approval,approvedMicros:quote.reservedMicros-1},{...approval,quoteFingerprint:'old'},{...approval,webReviewRef:''},null]){
  assert.throws(()=>reserveFlexiblePilotBudget({...args,approval:invalid}),{code:'PILOT_BUDGET_APPROVAL_REQUIRED'});
 }
 assert.deepEqual(readdirSync(directory),[]);
 const receipt=reserveFlexiblePilotBudget(args);
 assert.equal(receipt.networkExecuted,false);
 assert.equal(receipt.status,'reserved_no_dispatch');
 assert.equal(receipt.reservedMicros,quote.reservedMicros);
 assert.deepEqual(JSON.parse(readFileSync(join(directory,quote.caseId+'.reservation.json'),'utf8')),receipt);
 assert.throws(()=>reserveFlexiblePilotBudget(args),{code:'PILOT_ATTEMPT_ALREADY_RESERVED'});
});
