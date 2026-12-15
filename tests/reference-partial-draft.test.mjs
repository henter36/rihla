import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {partialReferenceTaskDefinition} from '../server/reference-partial-task-definition.mjs';
import {runPartialReferencePlanFixture} from '../server/reference-plan-task-transport.mjs';
import {readReferencePlanFixtureResult} from '../server/reference-plan-task-result.mjs';
import {projectPartialReferenceDraft,validatePartialReferenceDraft,projectPartialReferenceTaskDraft} from '../server/reference-partial-draft.mjs';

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

function partialRaw(fields){
 const raw=rawPlan(),day=raw.days[0];
 raw.schemaVersion=2;
 day.legs.splice(2,0,{...day.legs[0],id:'explicit-gap',fromId:'v2',toId:'v3',mode:'walk',
  departAt:day.date+'T14:00:00+01:00',arriveAt:day.date+'T14:15:00+01:00',durationMinutes:15,...fields});
 return raw;
}
function v2Response(value){
 const {task,strategy,version,fingerprint}=partialReferenceTaskDefinition();
 return {...response(value),identity:{task,strategy,version,fingerprint}};
}
const projectV2=raw=>projectPartialReferenceTaskDraft({response:v2Response(raw),...context});
test('new partial task has independent identity and closed nullable leg fields only',()=>{
 const legacy=referencePlanTaskDefinition(),next=partialReferenceTaskDefinition();
 assert.equal(legacy.version,1);assert.equal(next.version,2);
 assert.notEqual(legacy.fingerprint,next.fingerprint);
 const fields=next.format.schema.properties.days.items.properties.legs.items.properties;
 assert.deepEqual(fields.durationMinutes.type,['integer','null']);
 assert.equal(legacy.format.schema.properties.days.items.properties.legs.items.properties.durationMinutes.type,'integer');
 assert.throws(()=>readReferencePlanFixtureResult(v2Response(partialRaw({durationMinutes:null}))),{code:'REFERENCE_DEFINITION_MISMATCH'});
 assert.throws(()=>projectPartialReferenceTaskDraft({response:response(rawPlan()),...context}),{code:'REFERENCE_DEFINITION_MISMATCH'});
});
test('explicit null timing or mode becomes a reasoned gap without losing fixed visit or another day',()=>{
 for(const [fields,reason] of [[{durationMinutes:null},'missing_timing'],[{arriveAt:null},'missing_timing'],
  [{departAt:null,arriveAt:null,durationMinutes:null,mode:null},'missing_timing'],[{mode:null},'missing_mode']]){
  const raw=partialRaw(fields),original=structuredClone(raw),plan=projectV2(raw);
  assert.deepEqual(raw,original);
  const gap=plan.days[0].legs[2];
  assert.equal(gap.reason,reason);
  assert.deepEqual([gap.mode,gap.departAt,gap.arriveAt,gap.durationMinutes],[null,null,null,null]);
  assert.equal(plan.days[0].visits.find(v=>v.kind==='protected').start,870);
  assert.equal(plan.days[1].visits[0].start,600);
  assert.deepEqual(validatePartialReferenceDraft(plan,context),plan);
 }
});
test('known contradiction cannot be hidden by a null in another leg field',()=>{
 const conflicts=[
  {arriveAt:'2026-12-22T14:45:00+01:00',durationMinutes:null},
  {departAt:'2026-12-22T14:20:00+01:00',arriveAt:null,durationMinutes:30},
  {departAt:null,arriveAt:null,durationMinutes:60},
  {departAt:'invalid',arriveAt:null},
  {mode:null,durationMinutes:30},
  {mode:null,fromId:'other'},
  {durationMinutes:null,id:'v2'}
 ];
 for(const fields of conflicts){assert.throws(()=>projectV2(partialRaw(fields)),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'})}
 const missing=partialRaw({durationMinutes:null});
 delete missing.days[0].legs[2].durationMinutes;
 assert.throws(()=>projectV2(missing),{code:'REFERENCE_RESPONSE_INVALID'});
 const moved=partialRaw({durationMinutes:null});
 moved.days[0].visits.find(v=>v.kind==='protected').start=885;
 assert.throws(()=>projectV2(moved),{code:'REFERENCE_PARTIAL_DRAFT_INVALID'});
});

test('partial v2 task uses its own schema and fingerprint through an injected transport',async()=>{
 const value=partialRaw({durationMinutes:null}),definition=partialReferenceTaskDefinition();
 let calls=0;
 const fetcher=async(_url,options)=>{
  calls++;
  const body=JSON.parse(options.body);
  assert.equal(body.model,'synthetic-reference-partial');
  assert.equal(body.instructions,definition.instructions);
  assert.deepEqual(body.text.format,definition.format);
  return {ok:true,json:async()=>v2Response(value).raw};
 };
 const input={destination:'مدريد',request:'synthetic partial reference',...expectedDates,ownedAppointments};
 const result=await runPartialReferencePlanFixture(input,{fetcher,tripDays:2});
 assert.equal(calls,1);
 assert.equal(result.identity.fingerprint,definition.fingerprint);
 assert.equal(projectPartialReferenceTaskDraft({response:result,...context}).days[0].legs[2].reason,'missing_timing');
 await assert.rejects(runPartialReferencePlanFixture(input,{tripDays:2}));
 await assert.rejects(runPartialReferencePlanFixture(input,{fetcher:globalThis.fetch,tripDays:2}));
 assert.equal(calls,1);
});
