import {test} from 'node:test';
import assert from 'node:assert/strict';
import {referenceGeneralTaskDefinition} from '../server/reference-general-task-definition.mjs';
import {compactRequestCandidate,requestComponentBytes} from '../scripts/research-general-compact-request.mjs';

function request(flexibleDates){
 const {instructions,format}=referenceGeneralTaskDefinition({flexibleDates});
 return {model:'synthetic',store:false,instructions,input:JSON.stringify({destination:'Example',ownedAppointments:[{id:'fixed'}]}),
  tools:[{type:'web_search',search_context_size:'high'}],include:['web_search_call.action.sources'],
  tool_choice:'auto',max_tool_calls:40,max_output_tokens:72000,reasoning:{effort:'high'},text:{format}};
}
function expand(value,definitions){
 if(!value||typeof value!=='object')return value;
 if(Array.isArray(value))return value.map(item=>expand(item,definitions));
 if(value.$ref){
  assert.match(value.$ref,/^#\/\$defs\/\w+$/);
  const target=definitions[value.$ref.slice('#/$defs/'.length)];
  assert.ok(target,'reference must resolve');
  return expand(target,definitions);
 }
 return Object.fromEntries(Object.entries(value).filter(([key])=>key!=='$defs').map(([key,child])=>[key,expand(child,definitions)]));
}
for(const flexibleDates of [false,true]){
 test('compact schema preserves exact V4 shape and ordering, flexible='+flexibleDates,()=>{
  const original=request(flexibleDates),before=JSON.stringify(original);
  const candidate=compactRequestCandidate(original);
  const schema=candidate.text.format.schema;
  assert.equal(JSON.stringify(expand(schema,schema.$defs)),JSON.stringify(original.text.format.schema));
  assert.equal(JSON.stringify(original),before);
  const expanded=structuredClone(candidate);
  expanded.text.format.schema=expand(schema,schema.$defs);
  assert.deepEqual(expanded,original);
  assert.ok(requestComponentBytes(candidate).schema<requestComponentBytes(original).schema);
 });
 test('shorter instructions retain input, settings and compact shape, flexible='+flexibleDates,()=>{
  const original=request(flexibleDates),only=compactRequestCandidate(original);
  const candidate=compactRequestCandidate(original,{shortInstructions:true});
  assert.deepEqual({...candidate,instructions:only.instructions},only);
  assert.ok(requestComponentBytes(candidate).instructions<requestComponentBytes(only).instructions);
  assert.ok(candidate.instructions.includes('المواعيد والحجوزات'));
  assert.ok(candidate.instructions.includes('preliminaryOptions'));
  assert.ok(candidate.instructions.includes('returnCity=null'));
  assert.ok(candidate.instructions.includes('lodging.options'));
  assert.ok(candidate.instructions.includes('alternatives'));
  assert.equal(candidate.instructions.includes('requestReferenceDate'),flexibleDates);
 });
}
test('does not accept another task format',()=>{
 const body=request(false);body.text.format.name='other';
 assert.throws(()=>compactRequestCandidate(body),/Expected general V4/);
});
