// The receipt's raw response is read-only. This module builds no schedule and
// makes no network calls. It validates only the trusted local response schema.
import {isDeepStrictEqual} from 'node:util';
import {travelerAnswerTaskDefinition} from './reference-traveler-answer-definition.mjs';

const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function primitive(value,type){
 switch(type){
  case 'string':return typeof value==='string';
  case 'number':return Number.isFinite(value);
  case 'integer':return Number.isSafeInteger(value);
  case 'boolean':return typeof value==='boolean';
  case 'null':return value===null;
  default:return false;
 }
}
function matches(value,s,definitions){
 if(s.$ref)return matches(value,definitions[s.$ref.slice('#/$defs/'.length)],definitions);
 if(s.anyOf)return s.anyOf.some(item=>matches(value,item,definitions));
 if(s.type==='object')return object(value)&&Object.keys(value).length===s.required.length&&
  s.required.every(key=>Object.hasOwn(value,key)&&matches(value[key],s.properties[key],definitions));
 if(s.type==='array')return Array.isArray(value)&&value.every(item=>matches(item,s.items,definitions));
 return primitive(value,s.type)&&(!s.enum||s.enum.includes(value));
}
export function validateTravelerAnswer(answer){
 const schema=travelerAnswerTaskDefinition().format.schema;
 if(!matches(answer,schema,schema.$defs))throw new Error('TRAVELER_ANSWER_INVALID');
 return answer;
}
function identityMatches(identity,definition){
 return identity!=null&&identity.task===definition.task&&identity.strategy===definition.strategy&&
  identity.version===definition.version&&identity.fingerprint===definition.fingerprint;
}
function parseAnswer(raw){
 if(raw?.status!=='completed'||!Array.isArray(raw.output))throw new Error('TRAVELER_ANSWER_INCOMPLETE');
 const messages=raw.output.filter(item=>item?.type==='message');
 if(messages.some(item=>!Array.isArray(item.content)))throw new Error('TRAVELER_ANSWER_INVALID');
 const parts=messages.flatMap(item=>item.content);
 if(parts.some(part=>part?.type==='refusal'))throw new Error('TRAVELER_ANSWER_REFUSED');
 const texts=parts.filter(part=>part?.type==='output_text');
 if(texts.length!==1||typeof texts[0].text!=='string')throw new Error('TRAVELER_ANSWER_INVALID');
 let answer;
 try{answer=JSON.parse(texts[0].text)}catch{throw new Error('TRAVELER_ANSWER_INVALID')}
 return validateTravelerAnswer(answer);
}

export function readTravelerAnswer(snapshot,raw){
 if(!identityMatches(snapshot?.taskIdentity,travelerAnswerTaskDefinition()))throw new Error('TRAVELER_ANSWER_DEFINITION_MISMATCH');
 return parseAnswer(raw);
}
// The exact task is separately receipt-bound by the conversion ledger;
// nevertheless its output must use the same native answer schema.
export function readDateConversionAnswer(snapshot,raw){
 if(snapshot?.taskIdentity?.strategy!=='traveler_answer_date_conversion'||
  !isDeepStrictEqual(snapshot.requestBody?.text?.format,travelerAnswerTaskDefinition().format))throw new Error('TRAVELER_ANSWER_DEFINITION_MISMATCH');
 return parseAnswer(raw);
}
