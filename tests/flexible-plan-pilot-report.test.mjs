import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {flexiblePilotPlan,flexiblePilotReport} from '../server/flexible-plan-pilot-report.mjs';
import {assertSchema} from './contract-response-check.mjs';
const env={RIHLA_PLAN_MODEL:'fixture-strong',OPENAI_API_KEY:'private-test-key',
 RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_OPENAI_RATES_JSON:JSON.stringify({'fixture-strong':{
  inputUsdPerMillion:2,cachedUsdPerMillion:1,outputUsdPerMillion:8,searchUsdPerCall:0.01}})};
const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-v28-suggested-trip.json',import.meta.url),'utf8'));
function result(){
 const plan=structuredClone(example.draftReady.outcome.plan);
 delete plan.suggestedDates.source;
 plan.suggestedProgram={days:JSON.parse(JSON.stringify(plan.suggestedProgram.referencePlan.days,(key,value)=>{
  if(['readiness','cost','costEvidence','alternatives'].includes(key)){return undefined}
  if(value&&typeof value==='object'&&Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
  return value;
 }))};
 return {schemaVersion:2,result:'flexible',plan,uncertainties:[],question:null};
}
function response(value=result()){
 return {identity:flexiblePilotPlan(env).identity,raw:{status:'completed',model:'fixture-strong',
  output:[{type:'web_search_call',status:'completed'},
   {type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}],
  usage:{input_tokens:1000,input_tokens_details:{cached_tokens:100},output_tokens:2000,output_tokens_details:{reasoning_tokens:100}}}};
}
test('preflight is offline and never prints a credential or an authorization reference',()=>{
 const p=flexiblePilotPlan(env),text=JSON.stringify(p);
 assert.equal(p.identity.version,2);
 assert.equal(p.dispatchEnabled,false);
 assert.equal(p.networkExecuted,false);
 assert.equal(p.executionApproval,'required');
 assert.equal(p.configuration.dailyAttemptLimit,1);
 assert.equal(p.configuration.ratesConfigured,true);
 assert.equal(p.settings.max_tool_calls,56);
 assert.equal(p.settings.max_output_tokens,88000);
 assert.equal(p.settings.timeoutMs,240000);
 assert.equal(p.modelInput.timing.durationDays,null);
 for(const value of [env.OPENAI_API_KEY,example.request.authorizationRef,example.request.requestId])assert.ok(!text.includes(value));
 const missing=flexiblePilotPlan({});
 assert.equal(missing.configuration.apiKeyConfigured,false);
 assert.equal(missing.configuration.dailyAttemptLimit,0);
 assert.equal(missing.configuration.ratesConfigured,false);
});
test('pilot report keeps suggested dates, group cost and usage separate from verified facts',()=>{
 const p=flexiblePilotReport(response(),{env,elapsedMs:175000});
 assert.equal(p.result,'plan');
 assert.equal(p.independentReview,'pending');
 assert.equal(p.evidenceStatus,'unverified');
 assert.equal(p.days,4);
 assert.ok(p.visits>0);
 assert.equal(p.suggestedDates.source,'suggestion');
 assert.equal(p.estimatedGroupCost.unit,'party');
 assert.equal(p.usage.searchCalls,1);
 assert.ok(Math.abs(p.usage.estimatedUsd-0.0279)<0.0000001);
 assert.equal(p.diagnostics.citations,0);
 assert.equal(p.costBasis,'estimated_from_reported_usage_not_invoice');
 assert.equal(p.outcome.sources.length,0);
 assert.equal(p.bookingExecuted,false);
 assertSchema('UnifiedTripOutcomeProposed',p.outcome);
 assert.ok(!JSON.stringify(p).includes(example.request.authorizationRef));
});
test('a clarification, wrong task identity or incomplete provider response does not become a plan',()=>{
 const question={schemaVersion:2,result:'needs_input',plan:null,uncertainties:[],
  question:{field:'destination',question:'سؤال اصطناعي',reason:'سبب اصطناعي'}};
 const q=flexiblePilotReport(response(question),{env});
 assert.equal(q.result,'needs_input');
 assert.equal(q.days,0);
 const wrong=response();wrong.identity.version=1;
 const invalid=flexiblePilotReport(wrong,{env});
 assert.equal(invalid.result,'unreadable');
 assert.equal(invalid.outcome,null);
 const incomplete=response();incomplete.raw.status='incomplete';
 assert.equal(flexiblePilotReport(incomplete,{env}).result,'unreadable');
});
test('CLI has a plan-only mode and refuses execution even with credentials',()=>{
 const script=fileURLToPath(new URL('../scripts/research-flexible-pilot.mjs',import.meta.url));
 const opts={env:{...process.env,...env},encoding:'utf8',stdio:['ignore','pipe','pipe']};
 const p=JSON.parse(execFileSync(process.execPath,[script,'--plan'],opts));
 assert.equal(p.networkExecuted,false);
 assert.throws(()=>execFileSync(process.execPath,[script,'--execute'],opts),e=>e.status===1&&e.stderr.includes('PILOT_PLAN_ONLY'));
});

test('public pilot retains structured citations for independent review, not as verified traveler facts',()=>{
 const value=result(),day=value.plan.suggestedProgram.days[0],visit=day.visits[0];
 const claim={url:'https://example.invalid/public-pilot',quote:'Synthetic source excerpt for review'};
 visit.place.identity={basis:'source_reported',citations:[claim]};
 visit.hours={basis:'source_reported',citations:[claim]};
 value.plan.experiences.push({title:'تجربة للمراجعة',stopId:value.plan.stops[0].id,reason:'مراجعة المصدر مستقلة',citations:[claim]});
 const provider=response(value);
 provider.raw.privateJournal='not part of the structured report';
 provider.raw.output[0].action={sources:[{url:claim.url,privateField:'provider journal detail'}]};
 const p=flexiblePilotReport(provider,{env});
 assert.equal(p.result,'plan');
 assert.deepEqual(p.modelClaims,value);
 assert.equal(p.modelClaims.plan.suggestedProgram.days[0].visits[0].place.identity.citations[0].quote,claim.quote);
 assert.equal(p.outcome.sources.length,0);
 assert.equal(p.evidenceStatus,'unverified');
 assert.equal(p.independentReview,'pending');
 assertSchema('UnifiedTripOutcomeProposed',p.outcome);
 assert.ok(!JSON.stringify(p.outcome).includes(claim.quote));
 assert.ok(!JSON.stringify(p).includes('provider journal detail'));
 assert.ok(!JSON.stringify(p).includes('not part of the structured report'));
 assert.ok(!JSON.stringify(p).includes(env.OPENAI_API_KEY));
 // Invalid structured claims must not leak through a rejected result.
 const rejected=response(value);rejected.identity.version=1;
 assert.equal(flexiblePilotReport(rejected,{env}).modelClaims,null);
});
