import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectReferenceProtected} from '../server/reference-plan-protected-diagnostics.mjs';

const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
const schema=name=>JSON.parse(contract.split('\n').find(line=>line.startsWith('    '+name+': ')).slice(name.length+6));
const keys=(value,name)=>assert.deepEqual(new Set(Object.keys(value)),new Set(schema(name).required),name);
const {draft,saved,receipt,summary,save,ownedAppointments}=example;
const plan=draft.referencePlan;
test('proposed partial draft is distinct from legacy plans and execution approval',()=>{
 assert.equal(schema('ReferencePlanProposed').properties.version.const,1);
 assert.equal(schema('ReferencePlanV2Proposed').properties.version.const,2);
 assert.equal(schema('ReferencePartialPlanV3Proposed').properties.version.const,3);
 assert.equal(schema('ReferencePartialPlanV3Proposed')['x-status'],'proposed');
 assert.equal(schema('ReferencePartialDraftEnvelopeV3Proposed').properties.canApprove.const,false);
 assert.equal(schema('ReferencePartialSaveV3Proposed').properties.saveMode.const,'draft');
 keys(draft,'ReferencePartialDraftEnvelopeV3Proposed');
 keys(plan,'ReferencePartialPlanV3Proposed');
 keys(save,'ReferencePartialSaveV3Proposed');
 keys(receipt,'ReferencePartialSavedEnvelopeV3Proposed');
 keys(saved,'ReferencePartialSavedModelV3Proposed');
 assert.equal(draft.canApprove,false);
 assert.equal(draft.canSaveDraft,true);
 assert.equal(receipt.bookingExecuted,false);
 assert.equal(plan.readiness,'draft');
 assert.equal(summary.readiness,'draft');
 assert.deepEqual(saved.referencePlan,plan);
 assert.equal(saved.id,draft.trip.id);
 assert.equal(saved.revision,draft.trip.revision+1);
 assert.deepEqual(receipt.trip,{id:saved.id,revision:saved.revision});
});
test('the exact synthetic protected appointment and all days remain with an explicit gap',()=>{
 assert.deepEqual(plan.days.map(d=>d.date),['2026-12-22','2026-12-23']);
 assert.deepEqual(inspectReferenceProtected(plan,ownedAppointments),[]);
 assert.equal(plan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(plan.days[1].visits[0].start,600);
 const gaps=plan.days.flatMap(d=>d.legs.filter(l=>l.status==='unverified'));
 assert.equal(gaps.length,1);
 assert.equal(summary.unverifiedLegCount,gaps.length);
 const [gap]=gaps;
 keys(gap,'ReferenceUnverifiedLegV3Proposed');
 for(const key of ['mode','departAt','arriveAt','durationMinutes']){
  assert.equal(gap[key],null);
  assert.equal(schema('ReferenceUnverifiedLegV3Proposed').properties[key].type,'null');
 }
 for(const day of plan.days){
  keys(day,'ReferencePartialDayV3Proposed');
  const anchors=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
  assert.deepEqual(day.legs.map(l=>[l.fromId,l.toId]),anchors.slice(1).map((id,i)=>[anchors[i],id]));
  assert.equal(day.transitionStatus,day.legs.some(l=>l.status==='unverified')?'unverified':'unaffected');
 }
 const changed=structuredClone(plan);
 changed.days[0].visits.find(v=>v.kind==='protected').start=885;
 assert.equal(inspectReferenceProtected(changed,ownedAppointments)[0].code,'PROTECTED_CONFLICT');
});
