import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';

test('whole-trip task is versioned, stable and isolated from caller mutations',()=>{
 const first=referencePlanTaskDefinition(),second=referencePlanTaskDefinition();
 assert.equal(first.task,'plan_trip');
 assert.equal(first.strategy,'reference_model');
 assert.equal(first.version,1);
 assert.match(first.fingerprint,/^[a-f0-9]{64}$/);
 assert.deepEqual(first,second);
 first.format.schema.properties.days.items.properties.city.type='integer';
 assert.deepEqual(referencePlanTaskDefinition(),second);
});
test('raw task covers days, visits, places, transport and preliminary events',()=>{
 const fields=referencePlanTaskDefinition().format.schema.properties;
 const day=fields.days.items.properties;
 const visit=day.visits.items.properties;
 const leg=day.legs.items.properties;
 assert.ok(day.startPlace&&day.endPlace&&day.zone&&day.preliminaryOptions);
 assert.ok(visit.place&&visit.protectedActivityId&&visit.summary&&visit.hours);
 assert.ok(leg.departAt&&leg.arriveAt&&leg.durationMinutes);
 assert.ok(leg.mode.enum.includes('rail')&&leg.mode.enum.includes('flight'));
 assert.deepEqual(fields.result.enum,['plan','needs_input']);
 assert.ok(fields.question.anyOf);
});
test('provider schema cannot assert server verification, readiness or retrieval timestamp',()=>{
 const {format}=referencePlanTaskDefinition();
 const schema=JSON.stringify(format.schema);
 for(const field of ['verification','readiness','checkedAt','retrievedAt','fetchedAt','reviewId','bookingKey']){
  assert.ok(!schema.includes(JSON.stringify(field)),field);
 }
 const visit=format.schema.properties.days.items.properties.visits.items.properties;
 assert.deepEqual(visit.hours.properties.basis.enum,['source_reported','model_estimate','traveler','unknown']);
 assert.deepEqual(visit.hours.properties.citations.items.required,['url','quote']);
 assert.equal(format.strict,true);
});
function assertStrictObjects(node){
 if(node==null||typeof node!=='object'){return}
 if(node.type==='object'){
  assert.equal(node.additionalProperties,false);
  assert.deepEqual(new Set(node.required),new Set(Object.keys(node.properties)));
 }
 for(const child of Object.values(node)){assertStrictObjects(child)}
}
test('all structured response objects are closed with explicit required fields',()=>{
 assertStrictObjects(referencePlanTaskDefinition().format.schema);
});
