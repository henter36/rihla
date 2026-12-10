import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {pilotBudgetConfig,pilotRequestEnvelope,openPilotBudget} from '../server/research-v3-pilot-budget.mjs';
const rates={inputUsdPerMillion:2,cachedUsdPerMillion:1,outputUsdPerMillion:8,searchUsdPerCall:0.01};
const env={RIHLA_PILOT_USD_CAP:'4',RIHLA_PILOT_INPUT_TOKEN_BOUND:'1000000'};
const config=pilotBudgetConfig(env,rates);
const descriptor=JSON.stringify(['https://api.openai.com/v1/responses',{},JSON.stringify({model:'test',store:false,max_output_tokens:25000,max_tool_calls:12,tools:[{type:'web_search'}]})]);
const envelope=pilotRequestEnvelope(descriptor,'test',config);
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-pilot-budget-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'usage.sqlite');
 openUsageLedger(path).close();
 return path;
}
test('V3 pilot requires rates and explicit bounded approval before any live attempt',()=>{
 assert.throws(()=>pilotBudgetConfig(env,null),{code:'PILOT_RATES_REQUIRED'});
 assert.throws(()=>pilotBudgetConfig({...env,RIHLA_PILOT_USD_CAP:'4.01'},rates),{code:'PILOT_USD_CAP_INVALID'});
 assert.throws(()=>pilotBudgetConfig({...env,RIHLA_PILOT_INPUT_TOKEN_BOUND:''},rates),{code:'PILOT_INPUT_BOUND_REQUIRED'});
 assert.equal(envelope.maximum,2320000);
});
test('V3 budget reservation persists across independent launches and refuses the next call before transport',t=>{
 const path=setup(t),one=openPilotBudget(path,config),two=openPilotBudget(path,config);
 try{
  let calls=0;
  const send=b=>{const id=b.reserve(envelope);calls++;return id};
  const id=send(one);
  assert.throws(()=>send(two),{code:'PILOT_USD_CAP_REACHED'});
  one.finish(id,envelope,'failed');
  assert.equal(two.report().committedUsd,2.32);
  assert.throws(()=>send(two),{code:'PILOT_USD_CAP_REACHED'});
  assert.equal(calls,1);
 }finally{one.close();two.close()}
 const reopened=openPilotBudget(path,config);
 try{assert.throws(()=>reopened.reserve(envelope),{code:'PILOT_USD_CAP_REACHED'});assert.equal(reopened.report().attempts,1)}finally{reopened.close()}
});
test('V3 measured tokens reduce the held envelope but retain all search allowance; missing usage retains full reservation',t=>{
 const budget=openPilotBudget(setup(t),config);
 try{
  const id=budget.reserve(envelope);
  budget.finish(id,envelope,'response',{inputTokens:10000,outputTokens:1000,estimatedUsd:0.038});
  assert.equal(budget.report().committedUsd,0.148);
  assert.equal(budget.report().estimatedReportedUsd,0.038);
  const second=budget.reserve(envelope);budget.finish(second,envelope,'response',{});
  assert.equal(budget.report().committedUsd,2.468);
 }finally{budget.close()}
});
test('V3 observed cost bound violation prevents any subsequent attempt',t=>{
 const budget=openPilotBudget(setup(t),config);
 try{
  const id=budget.reserve(envelope);
  assert.throws(()=>budget.finish(id,envelope,'response',{inputTokens:1000001,outputTokens:1}),{code:'PILOT_COST_BOUND_EXCEEDED'});
  assert.throws(()=>budget.reserve(envelope),{code:'PILOT_COST_BOUND_EXCEEDED'});
  assert.equal(budget.report().boundViolations,1);
 }finally{budget.close()}
});
