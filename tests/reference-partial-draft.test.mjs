import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {projectPartialReferenceDraft,validatePartialReferenceDraft} from '../server/reference-partial-draft.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
const {ownedAppointments}=sample;
const expectedDates={startDate:'2026-12-22',endDate:'2026-12-23'};
const context={ownedAppointments,expectedDates};
function rawClaim(value){
 if(Array.isArray(value)){return value.map(item=>rawClaim(item))}
 if(value===null||typeof value!=='object'){return value}
 if(Object.hasOwn(value,'verification')){return {basis:value.basis,citations:[]}}
 return Object.fromEntries(Object.entries(value).filter(([key])=>!['readiness','transitionStatus'].includes(key))
  .map(([key,item])=>[key,rawClaim(item)]));
}
function rawPlan(){
 const days=sample.draft.referencePlan.days.map(day=>rawClaim({...day,legs:day.legs.filter(l=>l.status!=='unverified')}));
 return {schemaVersion:1,result:'plan',days,question:null};
}
function response(value){
 const {task,strategy,version,fingerprint}=referencePlanTaskDefinition();
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',output:[{type:'message',
  content:[{type:'output_text',text:JSON.stringify(value)}]}]}};
}
const project=(raw=rawPlan(),extra={})=>projectPartialReferenceDraft({response:response(raw),...context,...extra});
test('approved partial projection retains the two days and 14:30 protected visit without inventing transport',()=>{
 const raw=rawPlan(),original=structuredClone(raw),plan=project(raw);
 assert.deepEqual(raw,original);
 assert.equal(plan.version,3);
 assert.equal(plan.readiness,'draft');
 assert.deepEqual(plan.days.map(d=>d.date),[expectedDates.startDate,expectedDates.endDate]);
 assert.deepEqual(plan.days.map(d=>d.transitionStatus),['unverified','unaffected']);
 assert.equal(plan.days[0].visits.find(v=>v.kind==='protected').start,870);
 assert.equal(plan.days[1].visits[0].start,600);
 const gap=plan.days[0].legs.find(l=>l.status==='unverified');
 assert.deepEqual([gap.fromId,gap.toId],['v2','v3']);
 assert.deepEqual([gap.mode,gap.departAt,gap.arriveAt,gap.durationMinutes],[null,null,null,null]);
 assert.equal(plan.issues.filter(i=>i.code==='LEG_MISSING').length,1);
 assert.deepEqual(validatePartialReferenceDraft(plan,context),plan);
 assert.deepEqual(project(raw),plan);
});
test('projection cannot mask a protected mismatch, incomplete dates, or real timing conflict',()=>{
 const moved=rawPlan();
 moved.days[0].visits.find(v=>v.kind==='protected').start=885;
 assert.throws(()=>project(moved),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
 assert.throws(()=>project(rawPlan(),{ownedAppointments:[]}),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
 assert.throws(()=>project(rawPlan(),{expectedDates:{...expectedDates,endDate:'2026-12-24'}}),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
 const late=rawPlan(),day=late.days[0];
 day.legs.push({...day.legs[0],id:'late',fromId:'v2',toId:'v3',departAt:day.date+'T14:00:00+01:00',
  arriveAt:day.date+'T14:45:00+01:00',durationMinutes:45});
 assert.throws(()=>project(late),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
 const invalid=rawPlan();
 invalid.days[1].legs[0].toId='not-in-the-day';
 assert.throws(()=>project(invalid),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
});
test('partial validator rejects corrupted stored chain, metadata and gap values',()=>{
 const plan=project();
 const mutate=[
  p=>{p.days[0].transitionStatus='unaffected'},
  p=>{p.days[0].legs[2].toId='unowned'},
  p=>{p.days[0].legs[2].durationMinutes=0},
  p=>{p.days[0].legs.splice(0,1)},
  p=>{p.days[0].legs.splice(1,0,structuredClone(p.days[0].legs[0]))},
  p=>{p.days[0].legs.reverse()},
  p=>{p.issues=[]},
  p=>{p.readiness='conditional'}
 ];
 for(const change of mutate){
  const copy=structuredClone(plan);
  change(copy);
  assert.throws(()=>validatePartialReferenceDraft(copy,context),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
 }
 assert.throws(()=>validatePartialReferenceDraft(plan,{...context,ownedAppointments:[{...ownedAppointments[0],start:885}]}),
  {code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
});
