// Offline candidate reader for the #598 saved record. The trusted contract
// is the JSON-flow subset in the checked-in OpenAPI file, not a remote schema.
// No HTTP registration or change to the existing legacy/native readers.
import {readFileSync} from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {inspectUnifiedTiming,inspectUnifiedFlexibleOutcome,inspectUnifiedSuggestedPlan} from './unified-trip-diagnostics.mjs';

const fail=()=>Object.assign(new Error('UNIFIED_SAVED_RECORD_INVALID'),{code:'UNIFIED_SAVED_RECORD_INVALID'});
let schemas;
function getSchema(name){
 if(!schemas){
  const source=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
  schemas=new Map([...source.matchAll(/^ {4}(\w+): (\{.*\})$/gm)].map(m=>[m[1],JSON.parse(m[2])]));
 }
 return schemas.get(name);
}
const keywords=new Set(['description','x-status','$ref','oneOf','anyOf','type','const','enum','format','pattern',
 'minimum','maximum','minLength','minItems','uniqueItems','properties','required','additionalProperties','items']);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;

function matchesFormat(value,format){
 switch(format){
  case 'uuid':return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  case 'date':return validDate(value);
  case 'date-time':return /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)&&validDate(value.slice(0,10))&&Number.isFinite(Date.parse(value));
  case 'uri':try{new URL(value);return true}catch{return false}
  default:throw fail();
 }
}
function matchesType(value,type){
 switch(type){
  case 'object':return object(value);
  case 'array':return Array.isArray(value);
  case 'integer':return Number.isSafeInteger(value);
  case 'number':return Number.isFinite(value);
  case 'null':return value===null;
  case 'string':return typeof value==='string';
  case 'boolean':return typeof value==='boolean';
  default:throw fail();
 }
}
function matchesScalar(value,schema){
 if(Object.hasOwn(schema,'const')&&!isDeepStrictEqual(value,schema.const)){return false}
 if(schema.enum&&!schema.enum.includes(value)){return false}
 if(schema.type&&!([schema.type].flat()).some(t=>matchesType(value,t))){return false}
 if(typeof value==='number'){
  return !(schema.minimum!==undefined&&value<schema.minimum||schema.maximum!==undefined&&value>schema.maximum);
 }
 if(typeof value==='string'){
  return !(schema.minLength!==undefined&&[...value].length<schema.minLength||
   schema.pattern&&!new RegExp(schema.pattern).test(value)||schema.format&&!matchesFormat(value,schema.format));
 }
 return true;
}
function matchesObject(value,schema){
 if((schema.required??[]).some(key=>!Object.hasOwn(value,key))){return false}
 return Object.entries(value).every(([key,item])=>{
  const properties=schema.properties??{};
  if(Object.hasOwn(properties,key)){return matches(item,properties[key])}
  if(schema.additionalProperties===false){return false}
  return !object(schema.additionalProperties)||matches(item,schema.additionalProperties);
 });
}
function matchesArray(value,schema){
 if(schema.minItems!==undefined&&value.length<schema.minItems){return false}
 if(schema.uniqueItems&&value.some((item,i)=>value.slice(0,i).some(other=>isDeepStrictEqual(item,other)))){return false}
 return !schema.items||value.every(item=>matches(item,schema.items));
}
function matches(value,schema){
 if(!object(schema)||Object.keys(schema).some(key=>!keywords.has(key))){throw fail()}
 if(schema.$ref){
  if(!schema.$ref.startsWith('#/components/schemas/')){throw fail()}
  return matches(value,getSchema(schema.$ref.split('/').at(-1)));
 }
 if(schema.oneOf&&schema.oneOf.filter(part=>matches(value,part)).length!==1){return false}
 if(schema.anyOf&&!schema.anyOf.some(part=>matches(value,part))){return false}
 if(!matchesScalar(value,schema)){return false}
 if(Array.isArray(value)){return matchesArray(value,schema)}
 if(object(value)){return matchesObject(value,schema)}
 return true;
}
function validTrip(trip){
 if(!matches(trip,getSchema('UnifiedTripSavedProposed'))||inspectUnifiedTiming(trip.timing).length){return false}
 if(trip.kind==='flexible'){
  return (trip.timing.startDate===null||trip.timing.endDate===null)&&!inspectUnifiedFlexibleOutcome(trip).length&&
   !inspectUnifiedSuggestedPlan(trip.plan,trip).length;
 }
 return trip.timing.startDate!==null&&trip.timing.endDate!==null&&trip.journey.startDate===trip.timing.startDate&&
  trip.journey.endDate===trip.timing.endDate;
}
// Share the same contract validation for native saved records, without
// accepting the fixture envelope as a native record.
export function readUnifiedSavedTripValue(trip){
 if(!validTrip(trip)){throw fail()}
 return structuredClone(trip);
}
// Only converted records carry the original request. Older records do
// not gain an inferred link from destination, timing or other user data.
function validEnvelope(record){
 if(!object(record)||record.kind!=='private_flexible_fixture'){return false}
 if(record.version===1){return Object.keys(record).length===4}
 return record.version===2&&Object.keys(record).length===5&&record.trip?.kind==='dated'&&
  record.trip.revision>=2&&typeof record.creationRequestId==='string'&&
  matchesFormat(record.creationRequestId,'uuid')&&record.creationRequestId!==record.trip.requestId;
}
// Row must already have been selected under trusted owner scope. A valid
// shape is not proof of permission, booking protection or source accuracy.
export function readUnifiedSavedFixture(row){
 if(!row){return null}
 let record;
 try{record=JSON.parse(row.body)}catch{throw fail()}
 if(!validEnvelope(record)||!Number.isSafeInteger(record.resultRevision)||record.resultRevision<1||
  !validTrip(record.trip)||record.trip.id!==row.id||record.trip.revision!==row.revision){throw fail()}
 return structuredClone(record);
}

// Closed set of proposed fixture transport schemas, shared with the
// synthetic HTTP boundary. No trust or authorization is inferred by shape.
const transportSchemas=new Set(['UnifiedTripRequestProposed','UnifiedTripSaveProposed',
 'UnifiedTripFixtureAttemptProposed','UnifiedTripFixtureListProposed','UnifiedTripSavedProposed']);
export function matchesUnifiedFixtureShape(name,value){
 if(!transportSchemas.has(name)){throw fail()}
 return matches(value,getSchema(name));
}

// Separate experimental shape. Keep the transport allowlist unchanged.
export function matchesDatedDestinationShape(value){
 return matches(value,getSchema('UnifiedDatedDestinationSnapshotProposed'));
}
