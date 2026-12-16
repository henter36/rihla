// #603 proposal only. From the repository root after npm run build:
// node --test docs/design-proposals/603/gpt/madrid-v3-proof.mjs
// Synthetic projection and validation. No HTTP, persistence or provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {referencePlanTaskDefinition} from '../../../../server/reference-plan-task-definition.mjs';

import {projectPartialReferenceDraft,validatePartialReferenceDraft} from '../../../../server/reference-partial-draft.mjs';

const sample=JSON.parse(readFileSync(new URL('../../../../contracts/examples/proposed/reference-partial-schedule-v3.json',import.meta.url),'utf8'));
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

const before=project(),raw=rawPlan(),day=raw.days[1];
day.visits.shift();day.legs=day.legs.slice(2);
const after=project(raw);

function assertRemoval(candidate){
 assert.deepEqual(validatePartialReferenceDraft(candidate,context),candidate);
 const [first,second]=candidate.days;
 assert.equal(candidate.readiness,'draft');
 assert.equal(candidate.days.length,2);
 assert.deepEqual(first,before.days[0]);
 assert.equal(first.visits.find(v=>v.id==='v3').start,870);
 const prior=before.days[1];
 assert.deepEqual(prior.visits.map(v=>v.id),['v5','v6']);
 const [gap,back]=second.legs;
 assert.deepEqual(second,{...prior,visits:[prior.visits[1]],legs:[gap,prior.legs[2]],transitionStatus:'unverified'});
 assert.equal(back.fromId,'v6');
 assert.equal(back.toId,'d2:end');
 assert.deepEqual(gap,{id:gap.id,fromId:'d2:start',toId:'v6',status:'unverified',
  mode:null,departAt:null,arriveAt:null,durationMinutes:null,reason:'missing_leg'});
 assert.equal(candidate.issues.length,2);
 assert.deepEqual(candidate.issues[0],before.issues[0]);
 assert.equal(candidate.issues[1].activityId,gap.id);
 assert.equal(candidate.issues[1].code,'LEG_MISSING');
}
test('Madrid v3 retains both days, palace, market and return leg',()=>assertRemoval(after));
const changes=[
 ['protected time',p=>p.days[0].visits[2].start+=15],
 ['invented duration',p=>p.days[1].legs[0].durationMinutes=0],
 ['lost warning',p=>p.issues.pop()],
 ['lost day',p=>p.days.pop()],
 ['lost edge',p=>p.days[1].legs.shift()]
];
for(const [label,change] of changes){
 test('draft reader rejects '+label,()=>{
  const candidate=structuredClone(after);
  change(candidate);
  assert.throws(()=>validatePartialReferenceDraft(candidate,context));
 });
}
test('removal must also reject unrelated changes to a flexible visit',()=>{
 const altered=structuredClone(after);
 altered.days[1].visits[0].title='Otro mercado';
 assert.throws(()=>assertRemoval(altered));
});
