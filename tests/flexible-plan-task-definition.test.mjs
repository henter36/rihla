import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {flexiblePlanTaskDefinition} from '../server/flexible-plan-task-definition.mjs';

const openapi=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const approved=JSON.parse(openapi.split('\n').find(line=>line.startsWith('    UnifiedFlexiblePlanProposed: ')).split(': ').slice(1).join(': '));
function checkClosed(schema){
 if(schema.type==='object'){
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual(schema.required,Object.keys(schema.properties));
  for(const value of Object.values(schema.properties))checkClosed(value);
 }
 if(schema.type==='array')checkClosed(schema.items);
 for(const part of schema.anyOf??[])checkClosed(part);
}
test('flexible task is versioned and its definition is reproducibly fingerprinted',()=>{
 const d=flexiblePlanTaskDefinition();
 const {task,strategy,version,instructions,format,fingerprint}=d;
 assert.equal(task,'plan_flexible_trip');
 assert.equal(strategy,'reference_model');
 assert.equal(version,1);
 assert.equal(format.strict,true);
 assert.equal(fingerprint,createHash('sha256').update(JSON.stringify({task,strategy,version,instructions,format})).digest('hex'));
 assert.deepEqual(d,flexiblePlanTaskDefinition());
 checkClosed(format.schema);
});
test('model output aligns with approved flexible plan, without server-owned identities or readiness',()=>{
 const {schema}=flexiblePlanTaskDefinition().format;
 const plan=schema.properties.plan.anyOf[0];
 assert.deepEqual(plan.required,approved.required);
 assert.deepEqual(plan.properties.stops.items.required,approved.properties.stops.items.required);
 assert.deepEqual(plan.properties.experiences.items.required,['title','stopId','reason','citations']);
 assert.deepEqual(plan.properties.experiences.items.properties.citations.items.required,['url','quote']);
 for(const field of ['requestId','tripId','draftId','authorizationRef','readiness','bookingExecuted','days']){
  assert.ok(!Object.hasOwn(schema.properties,field));
  assert.ok(!Object.hasOwn(plan.properties,field));
 }
 assert.ok(plan.properties.estimatedCost.anyOf.some(s=>s.type==='null'));
});
test('definition is independent per call; caller mutation cannot change later tasks',()=>{
 const d=flexiblePlanTaskDefinition(),before=flexiblePlanTaskDefinition();
 d.format.schema.properties.result.enum.push('unexpected');
 assert.deepEqual(flexiblePlanTaskDefinition(),before);
});
