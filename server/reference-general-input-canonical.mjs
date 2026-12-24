// Canonicalize only the private rehearsal input. Existing provider task
// definitions, historical request bodies and stored byte hashes are unchanged.
import {createHash} from 'node:crypto';
function canonical(value){
 if(Array.isArray(value))return value.map(item=>canonical(item));
 if(value!==null&&typeof value==='object'){
  return Object.fromEntries(Object.keys(value).sort((a,b)=>a===b?0:a<b?-1:1).map(key=>[key,canonical(value[key])]));
 }
 return value;
}
export const canonicalInput=value=>canonical(value);
export const inputFingerprint=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
