import test from 'node:test';
import assert from 'node:assert/strict';
import {configuredReturnDefaults} from '../server/return-plan-config.mjs';
test('return defaults are suggested, independently configurable and not carrier rules',()=>{
 const base=configuredReturnDefaults({});
 assert.deepEqual(Object.values(base).map(x=>x.minutes),[180,15,30]);
 assert.ok(Object.values(base).every(x=>x.source==='suggested'));
 const changed=configuredReturnDefaults({RIHLA_RETURN_AIRPORT_MINUTES:'120',RIHLA_RETURN_ROUTE_MINUTES:'0',RIHLA_RETURN_CAR_MINUTES:'45'});
 assert.deepEqual(Object.values(changed).map(x=>x.minutes),[120,0,45]);
 for(const raw of ['0','-1','1.5','NaN','9007199254740991']){
  assert.throws(()=>configuredReturnDefaults({RIHLA_RETURN_AIRPORT_MINUTES:raw}),/RETURN_CONFIG_INVALID/);
 }
});
