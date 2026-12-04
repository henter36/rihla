// Dependency-free checker for the JSON-flow schema subset used by current
// responses. This is NOT a complete OpenAPI/JSON Schema validator.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const text=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const schemas=new Map([...text.matchAll(/^    (\w+): (\{.*\})$/gm)].map(m=>[m[1],JSON.parse(m[2])]));
export function assertSchema(name,value){
 function check(s,v,p){
  if(s.$ref){const target=schemas.get(s.$ref.split('/').at(-1));assert.ok(target,p+' unresolved '+s.$ref);return check(target,v,p)}
  if(s.anyOf||s.oneOf){const choices=s.anyOf??s.oneOf;const failures=[];let matches=0;for(const c of choices){try{check(c,v,p);matches++}catch(e){failures.push(e.message)}}assert.ok(s.oneOf?matches===1:matches>0,p+' union mismatch: '+failures.join('; '));return}
  if(Object.hasOwn(s,'const'))assert.deepEqual(v,s.const,p);
  if(s.enum)assert.ok(s.enum.includes(v),p+' unexpected enum '+JSON.stringify(v));
  const type=x=>x==='null'?v===null:x==='array'?Array.isArray(v):x==='object'?v!==null&&typeof v==='object'&&!Array.isArray(v):x==='integer'?Number.isInteger(v):x==='number'?typeof v==='number'&&Number.isFinite(v):typeof v===x;
  if(s.type)assert.ok([s.type].flat().some(type),p+' expected '+s.type);
  if(typeof v==='number'){if(s.minimum!==undefined)assert.ok(v>=s.minimum,p+' minimum');if(s.maximum!==undefined)assert.ok(v<=s.maximum,p+' maximum')}
  if(typeof v==='string'&&s.pattern)assert.match(v,new RegExp(s.pattern),p);
  if(Array.isArray(v)&&s.items)v.forEach((x,i)=>check(s.items,x,p+'['+i+']'));
  if(v!==null&&typeof v==='object'&&!Array.isArray(v)){for(const k of s.required??[])assert.ok(Object.hasOwn(v,k),p+' missing '+k);for(const [k,x] of Object.entries(v)){if(s.properties?.[k])check(s.properties[k],x,p+'.'+k);else if(s.additionalProperties&&typeof s.additionalProperties==='object')check(s.additionalProperties,x,p+'.'+k);else if(s.additionalProperties===false)assert.fail(p+' unexpected '+k)}}
 }
 assert.ok(schemas.has(name),'unknown flow schema '+name);check(schemas.get(name),value,name);
}
export function assertCurrentResponse(operation,status,value){
 const block=text.split(/^    (?:get|post|put|patch|delete):\n/m).find(b=>b.includes('operationId: "'+operation+'"'));
 assert.ok(block,operation);const response=block.split('      responses:\n')[1];assert.ok(response,operation+' responses');
 const statusBlock=response.split(/^        "\d{3}":\n/m);const statuses=[...response.matchAll(/^        "(\d{3})":\n/gm)].map(x=>x[1]);
 const part=statusBlock[statuses.indexOf(String(status))+1];assert.ok(part,operation+' HTTP '+status);
 const m=part.match(/^ {16}(\{.*\})$/m);assert.ok(m,operation+' response is not a flow schema');
 const s=JSON.parse(m[1]);if(s.$ref)return assertSchema(s.$ref.split('/').at(-1),value);
 if(s.type==='array'&&s.items?.$ref){assert.ok(Array.isArray(value),operation);for(const v of value)assertSchema(s.items.$ref.split('/').at(-1),v);return}
 assert.fail('Unsupported response root: '+operation);
}
