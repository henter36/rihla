import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectReferenceSchedule} from '../server/reference-plan-schedule-diagnostics.mjs';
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

// Proposal-only semantic oracle. These are NOT runtime admission tests.
// Implement the same invariants at server projection, save and read after approval.
function assertDayChain(day){
 const anchors=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
 assert.deepEqual(day.legs.map(l=>[l.fromId,l.toId]),anchors.slice(1).map((id,i)=>[anchors[i],id]));
 const gaps=day.legs.filter(l=>l.status==='unverified');
 assert.equal(day.transitionStatus,gaps.length?'unverified':'unaffected');
 return gaps.map(l=>({code:'LEG_MISSING',dayId:day.id,subjectId:l.toId}));
}
function assertPartialSemantics(candidate,count){
 assert.equal(candidate.readiness,'draft');
 assert.deepEqual(candidate.days.map(d=>d.date),['2026-12-22','2026-12-23']);
 assert.deepEqual(inspectReferenceProtected(candidate,ownedAppointments),[]);
 const expected=candidate.days.flatMap(day=>assertDayChain(day));
 assert.ok(expected.length>0);
 assert.equal(count,expected.length);
 const complete={days:candidate.days.map(day=>({...day,legs:day.legs.filter(l=>l.status!=='unverified')}))};
 assert.deepEqual(inspectReferenceSchedule(complete),expected);
}
test('proposal semantic oracle rejects inconsistent chains, status and count',()=>{
 assertPartialSemantics(plan,summary.unverifiedLegCount);
 const mutations=[
  d=>{d.transitionStatus='unaffected'},
  d=>{d.legs.find(l=>l.status==='unverified').toId='not-in-the-day'},
  d=>{d.legs.splice(0,1)},
  d=>{d.legs.splice(1,0,structuredClone(d.legs[0]))},
  d=>{d.legs.reverse()}
 ];
 for(const mutate of mutations){
  const candidate=structuredClone(plan);
  mutate(candidate.days[0]);
  assert.throws(()=>assertPartialSemantics(candidate,1));
 }
 assert.throws(()=>assertPartialSemantics(plan,0));
 assert.throws(()=>assertPartialSemantics(plan,2));
});
test('proposal semantic oracle rejects real timing conflicts and changed protected context',()=>{
 const late=structuredClone(plan);
 const day=late.days[0],gapIndex=day.legs.findIndex(l=>l.status==='unverified'),gap=day.legs[gapIndex];
 // Complete an edge with a known arrival after the protected 14:30.
 day.legs[gapIndex]={...day.legs[0],id:gap.id,fromId:gap.fromId,toId:gap.toId,
  departAt:day.date+'T14:00:00+01:00',arriveAt:day.date+'T14:45:00+01:00',durationMinutes:45};
 assert.ok(inspectReferenceSchedule(late).some(x=>x.code==='LEG_WINDOW_CONFLICT'));
 assert.throws(()=>assertPartialSemantics(late,1));
 const moved=structuredClone(plan);
 moved.days[0].visits.find(v=>v.kind==='protected').start=885;
 assert.throws(()=>assertPartialSemantics(moved,1));
 const missing=structuredClone(plan);
 missing.days.pop();
 assert.throws(()=>assertPartialSemantics(missing,1));
 assert.equal(plan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(plan.days[1].visits[0].start,600);
});
