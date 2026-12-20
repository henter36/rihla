import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema,assertSchemaFragment} from './contract-response-check.mjs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-lifecycle.json',import.meta.url),'utf8'));
const group=example.preview.journey.lodging[0];
const name='ReferenceLodgingGroupV2Proposed';

test('both contract checkers accept published nights and a valid leap day',()=>{
 for(const value of [group,{...group,nights:['2028-02-28','2028-02-29']}]){
  assertSchema(name,value);
  assert.deepEqual(validateAgainst(name,value),[]);
 }
});

test('both checkers reject missing, duplicated and impossible lodging dates without throwing a Date error',()=>{
 for(const nights of [[],['2026-12-22','2026-12-23','2026-12-22'],['2026-02-29'],['2026-13-01'],['2026-02-30'],['2026-2-01']]){
  const value={...group,nights};
  assert.throws(()=>assertSchema(name,value),{code:'ERR_ASSERTION'});
  assert.ok(validateAgainst(name,value).some(error=>error.includes('.nights')));
 }
});

test('array constraints apply without an items schema and compare JSON objects by value',()=>{
 const unique={type:'array',uniqueItems:true};
 const first={id:1,dates:['2026-12-22']};
 assert.throws(()=>assertSchemaFragment(unique,[first,{dates:[...first.dates],id:1}]),{code:'ERR_ASSERTION'});
 assertSchemaFragment(unique,[first,{...first,id:2}]);
 assertSchemaFragment({...unique,uniqueItems:false},[first,first]);
 assert.throws(()=>assertSchemaFragment({type:'array',maxItems:1},[1,2]),{code:'ERR_ASSERTION'});
});
