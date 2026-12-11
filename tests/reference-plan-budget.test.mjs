import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePlanBudget} from '../server/reference-plan-budget.mjs';

test('reference planning uses high reasoning and expands with known days',()=>{
 assert.deepEqual(referencePlanBudget(1),{reasoning:{effort:'high'},max_tool_calls:16,max_output_tokens:40000});
 assert.deepEqual(referencePlanBudget(7),{reasoning:{effort:'high'},max_tool_calls:56,max_output_tokens:88000});
 assert.deepEqual(referencePlanBudget(14),{reasoning:{effort:'high'},max_tool_calls:112,max_output_tokens:120000});
});
test('unknown duration does not require a traveler response; extreme input is bounded',()=>{
 for(const value of [undefined,null,0,-1,1.5,'14']){
  assert.deepEqual(referencePlanBudget(value),referencePlanBudget(7));
 }
 assert.deepEqual(referencePlanBudget(Number.MAX_SAFE_INTEGER),referencePlanBudget(14));
});
