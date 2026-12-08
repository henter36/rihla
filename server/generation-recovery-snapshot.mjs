// Read a single owner-scoped durable snapshot. This is evidence, not execution
// authority: policy binding, identity checks and ownership transfer are separate.
import {createHash} from 'node:crypto';
import {restoreJourneyProgress} from './generation-journey-progress.mjs';
import {validateDiscoveryCheckpoint} from './research-plan.mjs';
const fail=()=>Object.assign(new Error('STAGE_REQUIRES_REVIEW'),{code:'STAGE_REQUIRES_REVIEW'});
const reviewNames=new Set(['provider:primary_review','provider:supplement_discovery','provider:supplement_review','provider:critical_review']);
const inspectionNames=new Set(['inspect_primary','inspect_supplement','inspect_critical']);
function object(raw){
 const x=JSON.parse(raw);
 if(!x||typeof x!=='object'||Array.isArray(x)){throw fail()}
 return x;
}
function append(results,raw,names){
 if(raw===null)return;
 for(const [name,value] of Object.entries(object(raw))){
  if(!names.has(name)||Object.hasOwn(results,name)){throw fail()}
  results[name]=value;
 }
}
export function recoverySnapshot(row,id,at){
 if(!row)return null;
 if(createHash('sha256').update(row.resume_input).digest('hex')!==row.input_fingerprint){throw fail()}
 const input=object(row.resume_input);
 if(input.requestId!==id||!input.discoveryInput||!Array.isArray(input.days)||!input.days.length){throw fail()}
 const progress=row.journey_progress===null?null:object(row.journey_progress),results={};
 const hasEvidence=[row.discovery_checkpoint,row.review_checkpoints,row.inspection_checkpoints].some(v=>v!==null);
 if(hasEvidence&&(!progress||!Number.isSafeInteger(row.discovery_expires_at)||row.discovery_expires_at<=at)){throw fail()}
 if(row.discovery_checkpoint!==null)results['provider:discovery']=object(row.discovery_checkpoint);
 append(results,row.review_checkpoints,reviewNames);
 append(results,row.inspection_checkpoints,inspectionNames);
 if(progress)restoreJourneyProgress(progress,results);
 for(const name of ['provider:discovery','provider:supplement_discovery']){
  if(Object.hasOwn(results,name))validateDiscoveryCheckpoint(results[name],input.discoveryInput);
 }
 return {input,progress,results,claim:{executionToken:row.execution_token,progress:row.journey_progress}};
}
