// Boundary for the private rehearsal ledger, not an approval validator for a
// provider. Snapshots are produced by the trusted server preflight, not HTTP.
import {createHash} from 'node:crypto';
import {inputFingerprint} from './reference-general-input-canonical.mjs';
import {isTravelerAnswerSnapshot,validTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
export const fail=code=>Object.assign(new Error(code),{code});
export const hashText=bytes=>createHash('sha256').update(bytes).digest('hex');
export const jsonHash=value=>hashText(JSON.stringify(value));
export const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const label=value=>typeof value==='string'&&Boolean(value.trim());
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const invalid=()=>fail('REHEARSAL_SNAPSHOT_INVALID');
const corrupt=()=>fail('REHEARSAL_LEDGER_CORRUPT');
function taskMatches(body,task){
 const {task:name,strategy,version,fingerprint}=task;
 return label(body.instructions)&&object(body.text?.format)&&body.store===false&&
  fingerprint===jsonHash({task:name,strategy,version,instructions:body.instructions,format:body.text.format});
}
function snapshotIdentity(snapshot,ids){
 return object(snapshot)&&snapshot.mode==='rehearsal'&&snapshot.networkExecuted===false&&snapshot.dispatchApproved===false&&
  snapshot.requestId===ids.requestId&&snapshot.runId===ids.runId&&snapshot.input?.requestId===ids.requestId&&
  object(snapshot.input)&&snapshot.inputFingerprint===((snapshot.taskIdentity?.version===4||isTravelerAnswerSnapshot(snapshot))?inputFingerprint(snapshot.input):jsonHash(snapshot.input));
}
function validTask(task){
 return object(task)&&label(task.task)&&label(task.strategy)&&Number.isSafeInteger(task.version)&&digest(task.fingerprint);
}
function validBody(snapshot){
 const {status,contractGaps,requestBody,requestFingerprint,taskIdentity}=snapshot;
 if(!Array.isArray(contractGaps)||!contractGaps.every(value=>label(value))||!validTask(taskIdentity))return false;
 // The private conversion draft must never be wrapped in an ordinary plan
 // snapshot to use the existing claim/grant. Its own path needs explicit authority.
 if(taskIdentity.strategy==='traveler_answer_date_conversion')return false;
 if(status==='needs_contract')return contractGaps.length>0&&requestBody===null&&requestFingerprint===null;
 return status==='preview'&&contractGaps.length===0&&object(requestBody)&&
  requestFingerprint===jsonHash(requestBody)&&taskMatches(requestBody,taskIdentity)&&
  (!isTravelerAnswerSnapshot(snapshot)||validTravelerAnswerSnapshot(snapshot));
}
// JSON round-trip makes the bytes stored identical to the bytes checked.
export function checkedSnapshot(value,ids){
 const bytes=JSON.stringify(value),snapshot=JSON.parse(bytes);
 if(!snapshotIdentity(snapshot,ids)||!validBody(snapshot))throw invalid();
 return {bytes,fingerprint:hashText(bytes),snapshot};
}
export function storedJson(bytes,fingerprint){
 if(typeof bytes!=='string'||hashText(bytes)!==fingerprint)throw corrupt();
 try{return JSON.parse(bytes)}catch{throw corrupt()}
}
export function binding(row,snapshot){
 return {requestId:row.request_id,runId:row.run_id,inputFingerprint:snapshot.inputFingerprint,
  requestFingerprint:snapshot.requestFingerprint,snapshotFingerprint:row.snapshot_hash};
}
export function matchesBinding(expected,actual){
 return object(expected)&&Object.keys(expected).length===Object.keys(actual).length&&
  Object.entries(actual).every(([key,value])=>expected[key]===value);
}

