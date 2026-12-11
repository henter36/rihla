import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const ex=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-mobility-v2.json',import.meta.url),'utf8'));
function schema(name){
 const line=contract.split('\n').find(s=>s.startsWith('    '+name+': '));
 assert.ok(line,name);
 return JSON.parse(line.slice(name.length+6));
}
test('mobility v2 leaves the current input and v1 plan intact',()=>{
 assert.ok(schema('GenerationInput').properties.planning.required.includes('mode'));
 assert.equal(schema('ReferencePlanProposed').properties.version.const,1);
 const input=schema('ReferenceGenerationInputV2Proposed');
 assert.equal(input['x-status'],'proposed');
 assert.equal(input.properties.planning.required.includes('mode'),false);
 assert.equal(input.properties.planning.required.includes('mobility'),false);
 assert.equal(Object.hasOwn(ex.autoInput,'planning'),false);
 assert.deepEqual(input.properties.planning.required,[]);
 assert.deepEqual(new Set(input.required),new Set(['requestId','origin','destination','startDate','endDate','travelers','consent']));
 assert.equal(input.properties.planning.properties.start.default,540);
 assert.equal(input.properties.planning.properties.end.default,1200);
 for(const minimal of [ex.autoInput,ex.singleCityInput]){
  assert.equal(minimal.origin,'الرياض');
  assert.deepEqual(minimal.travelers,{adults:2,children:1});
  assert.equal(Object.hasOwn(minimal,'fixedAppointments'),false);
  assert.equal(Object.hasOwn(minimal,'planning'),false);
 }
 assert.equal(ex.preferredInput.planning.mobility.kind,'prefer');
 assert.equal(ex.requiredInput.planning.mobility.kind,'require');
 assert.deepEqual(ex.requiredInput.planning.mobility.modes,['car']);
});
test('mobility v2 examples preserve the plan and distinguish unknown and estimated costs',()=>{
 const plan=ex.draft.referencePlan;
 assert.equal(plan.version,2);
 assert.deepEqual(plan,ex.saved.referencePlan);
 const leg=schema('ReferenceLegV2Proposed'),cost=schema('ReferenceTransportCostV2Proposed');
 assert.equal(leg['x-status'],'proposed');
 assert.ok(leg.properties.mode.enum.includes('bike'));
 for(const d of plan.days){
  for(const l of d.legs){
   assert.deepEqual(new Set(Object.keys(l)),new Set(leg.required));
   for(const row of [l,...l.alternatives]){
    if(row.cost===null){assert.equal(row.costEvidence.basis,'unknown');continue}
    assert.deepEqual(new Set(Object.keys(row.cost)),new Set(cost.required));
    assert.ok(cost.properties.unit.enum.includes(row.cost.unit));
    assert.equal(row.costEvidence.basis,'model_estimate');
    assert.equal(row.cost.fetchedAt,null);
   }
  }
 }
 const alternatives=plan.days.flatMap(d=>d.legs.flatMap(l=>l.alternatives));
 assert.ok(alternatives.some(a=>a.mode==='walk'&&a.cost.amount===0));
 assert.ok(alternatives.some(a=>a.mode==='flight'&&a.durationMinutes===null&&a.cost===null));
 assert.equal(ex.draft.bookingExecuted,false);
});
