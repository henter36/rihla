import test from 'node:test';
import assert from 'node:assert/strict';
import {readReferencePlanFixtureResult} from '../server/reference-plan-task-result.mjs';
import {runReferencePlanFixture} from '../server/reference-plan-task-transport.mjs';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';

const {task,strategy,version,fingerprint}=referencePlanTaskDefinition();
const identity={task,strategy,version,fingerprint};
const fact={basis:'model_estimate',citations:[]};
const place={name:'Fixture place',address:null,identity:fact,location:fact};
const visit=(id,start)=>({id,title:id,place,kind:'place',protectedActivityId:null,start,
 durationMinutes:60,duration:fact,dateEvidence:fact,hours:fact,openingStart:null,openingEnd:null,
 summary:null,price:null,priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null});
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',city:'Fixture',start:540,end:1080,
 startPlace:place,endPlace:place,visits:[visit('v2',600),visit('v1',720)],legs:[
  {id:'l1',fromId:'d1:start',toId:'v2',mode:'rail',departAt:'2026-12-22T09:00:00+01:00',
   arriveAt:'2026-12-22T10:00:00+01:00',durationMinutes:60,duration:fact,note:null}
 ],preliminaryOptions:[],freeTimeNote:null};
const plan={schemaVersion:1,result:'plan',days:[day],question:null};
const question={schemaVersion:1,result:'needs_input',days:[],question:{question:'متى تبدأ الرحلة؟',reason:'essential_date_missing'}};
const rawFor=value=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
const response=value=>({identity,raw:rawFor(value)});

test('injected transport returns the full raw plan without changing order or mode',async()=>{
 const fetcher=async()=>({ok:true,json:async()=>rawFor(plan)});
 const result=await runReferencePlanFixture({request:'fixture'},{env:{OPENAI_MODEL:'fixture',OPENAI_API_KEY:'fixture'},fetcher});
 assert.deepEqual(readReferencePlanFixtureResult(result),plan);
});
test('essential question is distinct from a plan',()=>{
 assert.deepEqual(readReferencePlanFixtureResult(response(question)),question);
 for(const bad of [{...question,days:[day]},{...question,question:null},{...plan,days:[]},{...plan,question:question.question}]){
  assert.throws(()=>readReferencePlanFixtureResult(response(bad)),{code:'REFERENCE_RESPONSE_INVALID'});
 }
});
test('unknown or changed definition cannot be read as the current task',()=>{
 assert.throws(()=>readReferencePlanFixtureResult({...response(plan),identity:{...identity,fingerprint:'other'}}),{code:'REFERENCE_DEFINITION_MISMATCH'});
});
test('reject model verification claims and malformed nested fields',()=>{
 for(const patch of [{readiness:'ready'},{start:'600'},{duration:{...fact,verification:'supported'}}]){
  const bad={...plan,days:[{...day,visits:[{...day.visits[0],...patch}]}]};
  assert.throws(()=>readReferencePlanFixtureResult(response(bad)),{code:'REFERENCE_RESPONSE_INVALID'});
 }
});
test('incomplete, refused or ambiguous responses are never accepted',()=>{
 const raw=rawFor(plan);
 assert.throws(()=>readReferencePlanFixtureResult({identity,raw:{...raw,status:'incomplete'}}),{code:'REFERENCE_RESPONSE_INCOMPLETE'});
 const refusal={type:'message',content:[{type:'refusal',refusal:'fixture'}]};
 assert.throws(()=>readReferencePlanFixtureResult({identity,raw:{...raw,output:[...raw.output,refusal]}}),{code:'REFERENCE_RESPONSE_REFUSED'});
 assert.throws(()=>readReferencePlanFixtureResult({identity,raw:{...raw,output:[...raw.output,...raw.output]}}),{code:'REFERENCE_RESPONSE_INCOMPLETE'});
});
test('invalid JSON is not exposed in errors',()=>{
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:'bad private fixture'}]}]};
 assert.throws(()=>readReferencePlanFixtureResult({identity,raw}),{code:'REFERENCE_RESPONSE_INVALID',message:'REFERENCE_RESPONSE_INVALID'});
});
