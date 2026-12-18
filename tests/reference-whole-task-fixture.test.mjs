import test from 'node:test';
import assert from 'node:assert/strict';
import {referencePlanTaskDefinition} from '../server/reference-plan-task-definition.mjs';
import {partialReferenceTaskDefinition} from '../server/reference-partial-task-definition.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {runWholeReferenceTaskFixture} from '../server/reference-whole-task-fixture.mjs';

const input={requestId:'11111111-1111-4111-8111-111111111111',origin:'الرياض',destination:'مدريد وإشبيلية',
 startDate:'2026-12-22',endDate:'2026-12-25',travelers:{adults:2,children:1},consent:true};
const raw={status:'completed',output:[]};

function transport(){
 const calls=[];
 const fetcher=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),authorization:options.headers.Authorization});
  return {ok:true,json:async()=>raw};
 };
 return {calls,fetcher};
}
test('whole journey task is separate and asks for model-chosen days, transport and lodging claims without server authority',()=>{
 const before=[referencePlanTaskDefinition(),partialReferenceTaskDefinition()];
 const def=referenceWholeTaskDefinition(),schema=def.format.schema;
 assert.equal(def.version,3);
 assert.equal(def.format.strict,true);
 assert.deepEqual(schema.properties.schemaVersion.enum,[3]);
 assert.deepEqual(schema.required,Object.keys(schema.properties));
 const claims=schema.properties.journey.anyOf[0].properties;
 assert.deepEqual(Object.keys(claims),['origin','stops','travelSegments','lodging','dayBindings']);
 const segment=claims.travelSegments.items.properties;
 assert.ok(segment.mode.enum.includes('flight'));
 assert.ok(segment.alternatives.items.properties.cost);
 const lodging=claims.lodging.items.properties;
 assert.ok(lodging.options.items.properties.pricePerNight);
 assert.ok(lodging.chosenOptionId);
 assert.ok(schema.properties.days.items.properties.startPlace);
 for(const key of ['bookingStatus','protectedBookingId','bookingExecuted','verification','readiness','checkedAt','sourceIds']){
  assert.equal(JSON.stringify(schema).includes('"'+key+'"'),false,key);
 }
 assert.deepEqual([referencePlanTaskDefinition(),partialReferenceTaskDefinition()],before);
 assert.deepEqual(referenceWholeTaskDefinition(),def);
});
test('minimal dated journey reaches the existing model transport without invented stay, mode or anchor',async()=>{
 const {calls,fetcher}=transport();
 const result=await runWholeReferenceTaskFixture(input,{fetcher,readOwnedAppointments:()=>[],
  env:{OPENAI_API_KEY:'unused'},instructions:'untrusted override'});
 assert.equal(calls.length,1);
 const {body,authorization}=calls[0];
 const payload=JSON.parse(body.input),{task,strategy,version,fingerprint,format,instructions}=referenceWholeTaskDefinition();
 assert.equal(calls[0].url,'https://api.openai.com/v1/responses');
 assert.equal(authorization,'Bearer synthetic-not-a-provider-key');
 assert.equal(body.model,'synthetic-reference-whole');
 assert.equal(body.store,false);
 assert.equal(body.tool_choice,'auto');
 assert.equal(payload.origin,input.origin);
 assert.equal(payload.destination,input.destination);
 assert.deepEqual(payload.travelers,input.travelers);
 assert.equal(payload.startDate,input.startDate);
 assert.equal(payload.endDate,input.endDate);
 assert.deepEqual(payload.planning,{basePlace:null,zone:null,mobility:null,
  visitWindow:{start:540,end:1200,startBasis:'default',endBasis:'default'}});
 assert.deepEqual(payload.ownedAppointments,[]);
 assert.equal(Object.hasOwn(payload,'requestId'),false);
 assert.equal(Object.hasOwn(payload,'consent'),false);
 assert.deepEqual(body.text.format,format);
 assert.equal(body.instructions,instructions);
 assert.deepEqual(result,{identity:{task,strategy,version,fingerprint},raw});
});
test('owned fixed appointment is retained; missing or changed trusted context blocks dispatch',async()=>{
 const {calls,fetcher}=transport();
 const dated={...input,fixedAppointments:[{date:'2026-12-23',title:'Synthetic meeting',place:'Synthetic venue',start:600,duration:30}]};
 const trusted=[{id:'user-fixed-1',date:'2026-12-23',zone:null,title:'Synthetic meeting',place:'Synthetic venue',start:600,durationMinutes:30}];
 for(const readOwnedAppointments of [undefined,()=>[],()=>[{...trusted[0],start:601}]]){
  await assert.rejects(runWholeReferenceTaskFixture(dated,{fetcher,readOwnedAppointments}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 }
 assert.equal(calls.length,0);
 await runWholeReferenceTaskFixture(dated,{fetcher,readOwnedAppointments:requestId=>{
  assert.equal(requestId,input.requestId);
  return trusted;
 }});
 assert.deepEqual(JSON.parse(calls[0].body.input).ownedAppointments,trusted);
});
test('invalid consent and default transport never dispatch; provider failure is not retried',async()=>{
 const {calls,fetcher}=transport();
 await assert.rejects(runWholeReferenceTaskFixture({...input,consent:false},{fetcher,readOwnedAppointments:()=>[]}),
  {code:'REFERENCE_WHOLE_INPUT_INVALID'});
 assert.equal(calls.length,0);
 await assert.rejects(runWholeReferenceTaskFixture(input,{readOwnedAppointments:()=>[]} ),{code:'BAD_INPUT'});
 let attempts=0;
 await assert.rejects(runWholeReferenceTaskFixture(input,{readOwnedAppointments:()=>[],fetcher:async()=>{
  attempts++;
  return {ok:false,status:503};
 }}),{code:'PROVIDER_ERROR'});
 assert.equal(attempts,1);
});
