import test from 'node:test';
import assert from 'node:assert/strict';
import {runReferencePlanPilot} from '../server/reference-plan-task-transport.mjs';
import {referencePilotPlan,referencePilotReport,madridReferenceCase} from '../server/reference-pilot-report.mjs';
const env={RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'fixture-strong',OPENAI_MODEL:'fixture-legacy',
 OPENAI_API_KEY:'fixture',RIHLA_OPENAI_DAILY_LIMIT:'1'};
const question={schemaVersion:1,result:'needs_input',days:[],question:{question:'Fixture question',reason:'essential_input_missing'}};
const raw={status:'completed',model:'fixture-strong',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(question)}]}],
 usage:{input_tokens:100,output_tokens:200,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:50}}};
function fixture(){
 const calls=[],events=[];
 const ledger={reserve:(...args)=>{events.push(['reserve',args[0],args[1]]);return {attemptId:'a'}},
  finish:(id,outcome,metrics)=>{events.push(['finish',id,outcome,metrics])}};
 const fetcher=async(_url,options)=>{calls.push(JSON.parse(options.body));return {ok:true,json:async()=>raw}};
 return {calls,events,ledger,fetcher};
}
test('pilot requires explicit activation and dedicated model before transport',async()=>{
 const f=fixture(),input=madridReferenceCase().input;
 await assert.rejects(runReferencePlanPilot(input,{...f,env:{...env,RIHLA_REFERENCE_PILOT:'0'}}),{code:'BAD_INPUT'});
 await assert.rejects(runReferencePlanPilot(input,{...f,env:{...env,RIHLA_PLAN_MODEL:undefined}}),{code:'NOT_CONFIGURED'});
 await assert.rejects(runReferencePlanPilot(input,{fetcher:f.fetcher,env}),{code:'BAD_INPUT'});
 assert.equal(f.calls.length,0);
});
test('pilot uses one metered request and records actual reported metrics separately from review',async()=>{
 const f=fixture(),sample=madridReferenceCase();
 const response=await runReferencePlanPilot(sample.input,{...f,env,tripDays:sample.days});
 assert.equal(f.calls.length,1);
 assert.equal(f.calls[0].model,'fixture-strong');
 assert.deepEqual(f.calls[0].reasoning,{effort:'high'});
 assert.equal(f.calls[0].max_tool_calls,16);
 assert.equal(f.calls[0].max_output_tokens,40000);
 assert.deepEqual(f.events.map(e=>e[0]),['reserve','finish']);
 const report=referencePilotReport(response,{env,elapsedMs:123,sample});
 assert.equal(report.result,'needs_input');
 assert.equal(report.usage.outputTokens,200);
 assert.equal(report.usage.estimatedUsd,null);
 assert.equal(report.independentReview,'pending');
 assert.equal(report.expectedDatesMatched,false);
 assert.ok(!JSON.stringify(report).includes('fixture-legacy'));
});
test('unreadable response remains reported and plan mode does not claim network execution',async()=>{
 const f=fixture(),sample=madridReferenceCase();
 const response=await runReferencePlanPilot(sample.input,{...f,env,tripDays:1});
 const report=referencePilotReport({...response,raw:{...raw,status:'incomplete',incomplete_details:{reason:'max_output_tokens'}}},{env,elapsedMs:123,sample});
 assert.equal(report.result,'unreadable');
 assert.equal(report.plan,null);
 assert.equal(report.diagnostics.reason,'max_output_tokens');
 assert.equal(referencePilotPlan({OPENAI_MODEL:'legacy'}).model,null);
 assert.equal(referencePilotPlan(env).networkExecuted,false);
});
