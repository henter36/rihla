// Dependency-free checker for the JSON-flow schema subset used by current
// responses. This is NOT a complete OpenAPI/JSON Schema validator.
import {arrayConstraintErrors,calendarDate,calendarInstant} from './helpers/contract-schema.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const text=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const schemas=new Map([...text.matchAll(/^ {4}(\w+): (\{.*\})$/gm)].map(m=>[m[1],JSON.parse(m[2])]));

function isObject(value) {
  return value!==null&&typeof value==='object'&&!Array.isArray(value);
}
function hasType(value,type) {
  switch (type) {
    case 'null': return value===null;
    case 'array': return Array.isArray(value);
    case 'object': return isObject(value);
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value==='number'&&Number.isFinite(value);
    default: return typeof value===type;
  }
}
function checkReference(s,v,p) {
  const target=schemas.get(s.$ref.split('/').at(-1));
  assert.ok(target,p+' unresolved '+s.$ref);
  check(target,v,p);
}
function checkUnion(s,v,p) {
  const choices=s.anyOf??s.oneOf,failures=[];
  let matches=0;
  for (const choice of choices) {
    try {
      check(choice,v,p);
      matches++;
    } catch(e) {
      failures.push(e.message);
    }
  }
  assert.ok(s.oneOf?matches===1:matches>0,p+' union mismatch: '+failures.join('; '));
}
function checkScalar(s,v,p) {
  if (Object.hasOwn(s,'const')) {
    assert.deepEqual(v,s.const,p);
  }
  if (s.enum) {
    assert.ok(s.enum.includes(v),p+' unexpected enum '+JSON.stringify(v));
  }
  if (s.type) {
    assert.ok([s.type].flat().some(type=>hasType(v,type)),p+' expected '+s.type);
  }
  if (typeof v==='number') {
    if (s.minimum!==undefined) {
      assert.ok(v>=s.minimum,p+' minimum');
    }
    if (s.maximum!==undefined) {
      assert.ok(v<=s.maximum,p+' maximum');
    }
  }
  if (typeof v==='string'&&s.format==='date') {
    assert.ok(calendarDate(v),p+' invalid date');
  }
  if (typeof v==='string'&&s.format==='date-time') {
    assert.ok(calendarInstant(v),p+' invalid date-time');
  }
  if (typeof v==='string'&&s.pattern) {
    assert.match(v,new RegExp(s.pattern),p);
  }
}
function checkProperty(s,k,v,p) {
  if (s.properties?.[k]) {
    check(s.properties[k],v,p+'.'+k);
  } else if (s.additionalProperties&&typeof s.additionalProperties==='object') {
    check(s.additionalProperties,v,p+'.'+k);
  } else if (s.additionalProperties===false) {
    assert.fail(p+' unexpected '+k);
  }
}
function checkObject(s,v,p) {
  for (const k of s.required??[]) {
    assert.ok(Object.hasOwn(v,k),p+' missing '+k);
  }
  for (const [k,x] of Object.entries(v)) {
    checkProperty(s,k,x,p);
  }
}
function check(s,v,p) {
  if (s.$ref) {
    return checkReference(s,v,p);
  }
  if (s.anyOf||s.oneOf) {
    return checkUnion(s,v,p);
  }
  checkScalar(s,v,p);
  if (Array.isArray(v)) {
    const errors=arrayConstraintErrors(s,v,p);
    assert.equal(errors.length,0,errors.join(', '));
    if (s.items) v.forEach((x,i)=>check(s.items,x,p+'['+i+']'));
  }
  if (isObject(v)) {
    checkObject(s,v,p);
  }
}
export function assertSchema(name,value) {
  assert.ok(schemas.has(name),'unknown flow schema '+name);
  check(schemas.get(name),value,name);
}
function responseSchema(operation,status) {
  const block=text.split(/^ {4}(?:get|post|put|patch|delete):\n/m).find(b=>b.includes('operationId: "'+operation+'"'));
  assert.ok(block,operation);
  const response=block.split('      responses:\n')[1];
  assert.ok(response,operation+' responses');
  const statusBlock=response.split(/^ {8}"\d{3}":\n/m);
  const statuses=[...response.matchAll(/^ {8}"(\d{3})":\n/gm)].map(x=>x[1]);
  const part=statusBlock[statuses.indexOf(String(status))+1];
  assert.ok(part,operation+' HTTP '+status);
  const m=part.match(/^ {16}(\{.*\})$/m);
  assert.ok(m,operation+' response is not a flow schema');
  return JSON.parse(m[1]);
}
export function assertCurrentResponse(operation,status,value) {
  const s=responseSchema(operation,status);
  if (s.$ref) {
    return assertSchema(s.$ref.split('/').at(-1),value);
  }
  if (s.type==='array'&&s.items?.$ref) {
    assert.ok(Array.isArray(value),operation);
    for (const v of value) {
      assertSchema(s.items.$ref.split('/').at(-1),v);
    }
    return;
  }
  assert.fail('Unsupported response root: '+operation);
}

// Standalone design fragments can reference the official schemas without registering new routes.
export function assertSchemaFragment(schema,value) {
  check(schema,value,'fragment');
}
