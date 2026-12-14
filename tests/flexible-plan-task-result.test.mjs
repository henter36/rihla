import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
import {flexiblePlanTaskDefinition} from '../server/flexible-plan-task-definition.mjs';
import {projectFlexibleModelFixture} from '../server/flexible-plan-task-result.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-flexible.json',import.meta.url),'utf8'));
const url='https://example.org/fixture',quote='Synthetic garden description';
function fixture(){
 const request=structuredClone(sample.request);
 const plan=structuredClone(sample.flexible.plan);
 plan.experiences=[{title:'Fixture garden',stopId:plan.stops[0].id,reason:'Fixture',citations:[{url,quote}]}];
 const model={schemaVersion:1,result:'flexible',plan,uncertainties:[],question:null};
 const observations=[{id:'tool-source-1',url,title:'Fixture source',retrievedAt:'2026-12-13T05:00:00.000Z',text:quote}];
 const makeResponse=(value=model)=>({identity:flexiblePlanTaskDefinition(),raw:{status:'completed',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}});
 const input={request,draftId:sample.flexible.draftId,revision:1,observations,response:makeResponse()};
 return {input,model,makeResponse};
}
test('project plan without changing order and associate a quotation with a trusted retrieved source',()=>{
 const {input,model}=fixture(),before=structuredClone(input);
 const outcome=projectFlexibleModelFixture(input);
 assertSchema('UnifiedTripOutcomeProposed',outcome);
 assert.deepEqual(outcome.plan.stops,model.plan.stops);
 assert.equal(outcome.plan.estimatedCost,null);
 assert.deepEqual(outcome.plan.experiences[0].sourceIds,['tool-source-1']);
 assert.deepEqual(outcome.sources,[{id:'tool-source-1',url,title:'Fixture source',retrievedAt:'2026-12-13T05:00:00.000Z'}]);
 assert.equal(outcome.readiness,'conditional');
 assert.equal(outcome.bookingExecuted,false);
 assert.deepEqual(input,before);
});
test('missing or mismatched quotation leaves experience intact but without a source ID',()=>{
 for(const change of [x=>{x.observations=[]},x=>{x.observations[0].text='Different text'},x=>{x.observations[0].url='https://example.org/other'}]){
  const {input}=fixture();change(input);
  const result=projectFlexibleModelFixture(input);
  assert.equal(result.plan.experiences[0].title,'Fixture garden');
  assert.deepEqual(result.plan.experiences[0].sourceIds,[]);
  assert.deepEqual(result.sources,[]);
  assert.equal(result.uncertainties.length,2);
 }
});
test('task identity, malformed response, and invented server fields fail shape decoding',()=>{
 const {input,model,makeResponse}=fixture();
 assert.throws(()=>projectFlexibleModelFixture({...input,response:{...input.response,identity:{...input.response.identity,fingerprint:'other'}}}),{code:'REFERENCE_DEFINITION_MISMATCH'});
 assert.throws(()=>projectFlexibleModelFixture({...input,response:makeResponse({...model,bookingExecuted:true})}),{code:'REFERENCE_RESPONSE_INVALID'});
 assert.throws(()=>projectFlexibleModelFixture({...input,response:{...input.response,raw:{...input.response.raw,status:'incomplete'}}}),{code:'REFERENCE_RESPONSE_INCOMPLETE'});
});
test('dangling stop reference or invalid cost cannot become a savable result',()=>{
 for(const change of [x=>{x.plan.experiences[0].stopId='missing'},x=>{x.plan.estimatedCost={min:20,max:10,currency:'SAR',unit:'party',basis:'Fixture'}}]){
  const {input,model,makeResponse}=fixture();change(model);
  assert.throws(()=>projectFlexibleModelFixture({...input,response:makeResponse()}),{code:'FLEXIBLE_MODEL_PLAN_INVALID'});
 }
});
test('one-sided date is preserved in the request; two dates do not use this fixture path',()=>{
 const {input}=fixture();
 input.request.timing.startDate='2027-01-03';
 const before=structuredClone(input.request);
 assert.equal(projectFlexibleModelFixture(input).kind,'flexible');
 assert.deepEqual(input.request,before);
 input.request.timing.endDate='2027-01-06';
 assert.throws(()=>projectFlexibleModelFixture(input),{code:'FLEXIBLE_REQUEST_REVIEW_REQUIRED'});
});
test('essential clarification is not a plan and cannot invent server identities',()=>{
 const {input,makeResponse}=fixture();
 input.response=makeResponse({schemaVersion:1,result:'needs_input',plan:null,uncertainties:[],
  question:{field:'destination',question:'Fixture question',reason:'Fixture reason'}});
 const result=projectFlexibleModelFixture(input);
 assertSchema('UnifiedTripOutcomeProposed',result);
 assert.equal(result.kind,'clarification');
 assert.equal(result.readiness,'not_ready');
 assert.equal(result.questions.length,1);
 assert.equal(result.requestId,input.request.requestId);
});
