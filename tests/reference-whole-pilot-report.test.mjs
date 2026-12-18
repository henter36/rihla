import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {wholeReferencePilotCase,wholeReferencePilotPlan,wholeReferencePilotRequest,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {runWholeReferenceTaskFixture} from '../server/reference-whole-task-fixture.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const env={RIHLA_PLAN_MODEL:'sample-model',OPENAI_API_KEY:'not-a-real-key',RIHLA_OPENAI_RATES_JSON:JSON.stringify({
 'sample-model':{inputUsdPerMillion:2,cachedUsdPerMillion:1,outputUsdPerMillion:8,searchUsdPerCall:0.01}})};
const omit=(value,keys)=>Object.fromEntries(Object.entries(value).filter(([key])=>!keys.includes(key)));
const proposal=['origin','bookingStatus','protectedBookingId'];
function claim(value){
 if(Array.isArray(value))return value.map(item=>claim(item));
 if(value===null||typeof value!=='object')return value;
 if(Object.hasOwn(value,'verification'))return {basis:value.basis,citations:[]};
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='fetchedAt').map(([key,item])=>[key,claim(item)]));
}
function value(){
 const source=structuredClone(sample.draft.journey);
 const journey=omit(source,['version','startDate','endDate','travelers','referencePlan','bookingExecuted']);
 journey.travelSegments=journey.travelSegments.map(segment=>omit(segment,proposal));
 journey.lodging=journey.lodging.map(group=>({...omit(group,['selection']),
  options:group.options.map(item=>omit(item,[...proposal,'sourceIds']))}));
 const days=source.referencePlan.days.map(day=>({...day,visits:day.visits.map(item=>omit(item,['readiness'])),
  legs:day.legs.map(item=>omit(item,['cost','costEvidence','alternatives']))}));
 return claim({schemaVersion:3,result:'plan',days,question:null,journey});
}
function response(result=value(),{search=true}={}){
 const {task,strategy,version,fingerprint}=referenceWholeTaskDefinition();
 const annotations=search?[{type:'url_citation',url:'https://example.test/source'}]:[];
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',model:'sample-model',
  usage:{input_tokens:1000,output_tokens:2000,input_tokens_details:{cached_tokens:100},output_tokens_details:{reasoning_tokens:500}},
  output:[...(search?[{type:'web_search_call',status:'completed',action:{sources:[{url:'https://example.test/source'}]}}]:[]),{type:'message',content:[
   {type:'output_text',text:JSON.stringify(result),annotations}]}]}};
}

test('public plan builds exactly the request used by the whole fixture, without credentials or a network call',async()=>{
 const plan=wholeReferencePilotPlan(env);
 assert.equal(plan.caseId,'MAD-SEV-WHOLE-01');
 assert.deepEqual(wholeReferencePilotCase().input,sample.input);
 assert.equal(plan.tripDays,4);
 assert.equal(plan.settings.max_tool_calls,32);
 assert.equal(plan.settings.max_output_tokens,64000);
 assert.equal(plan.settings.timeoutMs,240000);
 assert.equal(plan.networkExecutedByReport,false);
 assert.equal(plan.dispatchApproved,false);
 assert.equal(plan.monetaryCap,false);
 assert.equal(JSON.stringify(plan).includes(env.OPENAI_API_KEY),false);
 const body=plan.requestBody,payload=JSON.parse(body.input);
 assert.deepEqual(body,wholeReferencePilotRequest(env.RIHLA_PLAN_MODEL));
 assert.equal(body.store,false);
 assert.equal(body.tools[0].type,'web_search');
 assert.equal(body.tool_choice,'auto');
 assert.deepEqual(body.include,['web_search_call.action.sources']);
 assert.equal(payload.planning.basePlace,null);
 assert.equal(payload.planning.mobility,null);
 assert.equal(Object.hasOwn(payload,'requestId'),false);
 assert.equal(Object.hasOwn(payload,'consent'),false);
 assert.deepEqual(payload.ownedAppointments,[]);
 let captured;
 await runWholeReferenceTaskFixture(wholeReferencePilotCase().input,{readOwnedAppointments:()=>[],
  fetcher:async(_url,options)=>{captured=JSON.parse(options.body);return {ok:true,json:async()=>response().raw}}});
 assert.deepEqual({...captured,model:env.RIHLA_PLAN_MODEL},body);
 assert.equal(wholeReferencePilotPlan({OPENAI_MODEL:'legacy'}).requestBody,null);
});

test('report records search and metered usage from supplied JSON, without claiming evidence validation',()=>{
 const raw=value();
 raw.journey.travelSegments[1].costEvidence={basis:'source_reported',citations:[{url:'https://example.test/fare',quote:'sample fare'}]};
 const report=wholeReferencePilotReport(response(raw),{env,elapsedMs:400});
 assert.equal(report.result,'conditional_draft');
 assert.equal(report.searchObserved,true);
 assert.equal(report.citationAnnotations,1);
 assert.deepEqual(report.providerReportedSourceRefs,{consulted:['https://example.test/source'],cited:['https://example.test/source']});
 assert.equal(report.usage.inputTokens,1000);
 assert.equal(report.usage.reasoningTokens,500);
 assert.ok(Math.abs(report.usage.estimatedUsd-0.0279)<1e-9);
 assert.equal(report.costBasis,'estimated_from_reported_usage_not_invoice');
 assert.equal(report.independentReview,'pending');
 assert.equal(report.networkExecutedByReport,false);
 assert.equal(report.bookingExecuted,false);
 assert.equal(report.projected.journey.travelSegments[1].cost,null);
 assert.deepEqual(report.claims,raw);
 assert.deepEqual(report.metrics.plannedDates,['2026-12-22','2026-12-23','2026-12-24','2026-12-25']);
 assert.equal(report.metrics.expectedDatesMatched,true);
 assert.equal(report.metrics.expectedCityLabelsMatched,true);
 assert.equal(report.metrics.mainTransportSegments,3);
 assert.equal(report.metrics.lodgingNights,3);
 assert.ok(report.metrics.lodgingOptions>0);
 assert.ok(report.metrics.transportAlternatives>0);
 assert.equal(Object.hasOwn(report,'raw'),false);
 assert.equal(JSON.stringify(report).includes(env.OPENAI_API_KEY),false);
});
test('unsourced and conflict responses are visible as such rather than being counted as verified',()=>{
 const unsupported=wholeReferencePilotReport(response(value(),{search:false}),{env:{}});
 assert.equal(unsupported.result,'conditional_draft');
 assert.equal(unsupported.searchObserved,false);
 assert.equal(unsupported.citationAnnotations,0);
 assert.equal(unsupported.providerReportedSourceRefs,null);
 assert.equal(unsupported.usage.estimatedUsd,null);
 assert.equal(unsupported.independentReview,'pending');
 const bad=value();bad.journey.origin.city='Different origin';
 const review=wholeReferencePilotReport(response(bad),{env});
 assert.equal(review.result,'review_needed');
 assert.ok(review.projected.issues.some(issue=>issue.code==='WHOLE_ORIGIN_CONTEXT_REVIEW'));
 assert.equal(review.projected.candidate.bookingExecuted,false);
});
test('incomplete, refused, wrong version and missing responses cannot yield a conditional draft',()=>{
 const incomplete=response();incomplete.raw.status='incomplete';incomplete.raw.incomplete_details={reason:'max_output_tokens'};
 const refused=response();refused.raw.output=[{type:'message',content:[{type:'refusal'}]}];
 const wrong=response();wrong.identity.fingerprint='wrong';
 for(const invalid of [incomplete,refused,wrong,undefined]){
  const report=wholeReferencePilotReport(invalid,{env});
  assert.equal(report.result,'unreadable');
  assert.equal(report.claims,null);
  assert.equal(report.projected,null);
  assert.equal(report.metrics,null);
 }
 assert.equal(wholeReferencePilotReport(incomplete,{env}).diagnostics.reason,'max_output_tokens');
 assert.equal(wholeReferencePilotReport(refused,{env}).diagnostics.refused,true);
 assert.equal(wholeReferencePilotReport(wrong,{env}).errorCode,'REFERENCE_DEFINITION_MISMATCH');
});
test('the report keeps the model question separate and never turns it into a generated plan',()=>{
 const reason=referenceWholeTaskDefinition().format.schema.properties.question.anyOf[0].properties.reason.enum[0];
 const question={schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'سؤال افتراضي',reason}};
 const report=wholeReferencePilotReport(response(question),{env});
 assert.equal(report.result,'needs_input');
 assert.equal(report.metrics,null);
 assert.deepEqual(report.projected,{status:'needs_input',...question.question});
});

test('completed search metadata survives without textual citation annotations; failed calls and credential URLs do not',()=>{
 const supplied=response();
 supplied.raw.output[1].content[0].annotations=[];
 supplied.raw.output[0].action.sources.push({url:'https://example.test/source'},{url:'https://name:password@example.test/hidden'},{url:'http://example.test/plain'});
 supplied.raw.output.push({type:'web_search_call',status:'failed',action:{sources:[{url:'https://example.test/failed'}]}});
 const report=wholeReferencePilotReport(supplied,{env});
 assert.equal(report.searchObserved,true);
 assert.equal(report.citationAnnotations,0);
 assert.equal(report.diagnostics.searchCalls,2);
 assert.deepEqual(report.providerReportedSourceRefs,{consulted:['https://example.test/source'],cited:[]});
 assert.equal(report.independentReview,'pending');
});
