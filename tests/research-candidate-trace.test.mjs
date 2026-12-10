import test from 'node:test';
import assert from 'node:assert/strict';
import {projectCandidateTrace} from '../server/research-candidate-trace.mjs';
import {validateModelFirstCheckpoint} from '../server/research-model-first-checkpoint.mjs';
const first={index:0,disposition:'selected_for_review',candidateId:'activity-1',evidenceId:'e1'};
const duplicate={index:1,disposition:'not_selected',reason:'DUPLICATE',relatedCandidateId:'activity-1'};
const cards=[{id:'activity-1'}];
test('trace preserves candidate disposition and strips arbitrary fields',()=>{
 assert.deepEqual(projectCandidateTrace([{...first,raw:'secret'},duplicate],2,cards),[first,duplicate]);
});
test('trace rejects lost or inconsistent rows and unknown references',()=>{
 for(const rows of [[first],[first,{...duplicate,index:0}],[first,{...duplicate,relatedCandidateId:'activity-2'}],[{...first,evidenceId:'e2'},duplicate],[{...first,disposition:'deferred',reason:'CANDIDATE_NOT_SELECTED_FOR_REVIEW'},duplicate]]){
  assert.throws(()=>projectCandidateTrace(rows,2,cards),{code:'INVALID_CANDIDATE_TRACE'});
 }
});
test('old checkpoint is replayable but does not acquire fabricated trace',()=>{
 const input={destination:'Madrid',startDate:'2026-12-22',endDate:'2026-12-22'};
 const checkpoint={...input,version:1,status:'research_candidate',researchStrategy:'model_first',cards,unparsedEvidenceBlocks:[]};
 assert.equal(validateModelFirstCheckpoint(checkpoint,input).candidateTrace,undefined);
 const recovered=validateModelFirstCheckpoint({...checkpoint,generatedCandidates:2,candidateTrace:[first]},input);
 assert.deepEqual(recovered.cards,cards);
 assert.equal(recovered.candidateTrace,undefined);
 assert.deepEqual(recovered.candidateTraceDiagnostic,{status:'diagnostic_unavailable',code:'CANDIDATE_TRACE_INVALID'});
 assert.throws(()=>validateModelFirstCheckpoint({...checkpoint,destination:'Different'},input),{code:'INVALID_DISCOVERY_CHECKPOINT'});
});
