// Read the whole-plan response without rebuilding or reordering the itinerary.
// Shape validation is not evidence validation, schedule approval or persistence.
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function matchesType(value,type){
 switch(type){
  case 'object':return object(value);
  case 'array':return Array.isArray(value);
  case 'integer':return Number.isSafeInteger(value);
  case 'number':return Number.isFinite(value);
  case 'string':return typeof value==='string';
  case 'null':return value===null;
  default:return false;
 }
}
function matchesObject(value,schema){
 const keys=Object.keys(value);
 if(schema.additionalProperties!==false||keys.length!==schema.required.length){return false}
 return schema.required.every(key=>Object.hasOwn(value,key)&&matches(value[key],schema.properties[key]));
}
// The trusted versioned task uses only this closed subset of JSON Schema.
// Unknown schema types fail closed; this is not a general schema validator.
function matches(value,schema){
 if(schema.anyOf){return schema.anyOf.some(part=>matches(value,part))}
 const types=Array.isArray(schema.type)?schema.type:[schema.type];
 if(!types.some(type=>matchesType(value,type))){return false}
 if(schema.enum&&!schema.enum.includes(value)){return false}
 if(schema.type==='object'){return matchesObject(value,schema)}
 if(schema.type==='array'){return value.every(item=>matches(item,schema.items))}
 return true;
}
function responseText(raw){
 if(!Array.isArray(raw?.output)){throw fail('REFERENCE_RESPONSE_INVALID')}
 const messages=raw.output.filter(item=>item?.type==='message');
 if(messages.some(item=>!Array.isArray(item.content))){throw fail('REFERENCE_RESPONSE_INVALID')}
 const parts=messages.flatMap(item=>item.content);
 if(parts.some(part=>part?.type==='refusal')||raw.incomplete_details?.reason==='content_filter'){
  throw fail('REFERENCE_RESPONSE_REFUSED');
 }
 const texts=parts.filter(part=>part?.type==='output_text');
 if(raw.status!=='completed'||texts.length!==1){throw fail('REFERENCE_RESPONSE_INCOMPLETE')}
 if(typeof texts[0].text!=='string'){throw fail('REFERENCE_RESPONSE_INVALID')}
 return texts[0].text;
}
function parse(text){
 try{return JSON.parse(text)}catch{throw fail('REFERENCE_RESPONSE_INVALID')}
}
function matchesIdentity(identity,definition){
 return identity!=null&&identity.task===definition.task&&identity.strategy===definition.strategy&&
  identity.version===definition.version&&identity.fingerprint===definition.fingerprint;
}
function validResult(result){
 if(result.result==='plan'){return result.question===null&&result.days.length>0}
 return result.days.length===0&&result.question!==null&&result.question.question.trim().length>0;
}
function checkedDefinition(identity){
 const definition=referencePlanTaskDefinition();
 if(!matchesIdentity(identity,definition)){throw fail('REFERENCE_DEFINITION_MISMATCH')}
 return definition;
}
function checkedValue(result,definition){
 if(!matches(result,definition.format.schema)||!validResult(result)){throw fail('REFERENCE_RESPONSE_INVALID')}
 // No evidence is accepted on the strength of raw citations. Dates, local
 // time zones, protected context and feasibility are checked separately.
 return result;
}
export function readReferencePlanFixtureResult(response){
 const definition=checkedDefinition(response?.identity);
 return checkedValue(parse(responseText(response.raw)),definition);
}
// Stored public pilot report is a structured claim, not a fresh provider response.
export function readReferencePlanReportValue(identity,plan){
 return structuredClone(checkedValue(plan,checkedDefinition(identity)));
}

// Internal reuse by versioned plan tasks. Only a locally constructed task
// definition may be supplied. This does not establish evidence or readiness.
export function readVersionedPlanTaskValue(response,definition){
 if(!matchesIdentity(response?.identity,definition)){throw fail('REFERENCE_DEFINITION_MISMATCH')}
 const value=parse(responseText(response.raw));
 if(!matches(value,definition.format.schema)){throw fail('REFERENCE_RESPONSE_INVALID')}
 return value;
}
