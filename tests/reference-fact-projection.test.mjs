import test from 'node:test';
import assert from 'node:assert/strict';
import {projectReferenceFact} from '../server/reference-fact-projection.mjs';

const scope={subjectId:'v1',identity:'museum:branch-a',field:'hours',date:'2026-12-22'};
const value={start:540,end:1020};
const claim={...scope,value,basis:'source_reported',verification:'supported',sourceIds:['invented']};
const stamp='2026-12-11T01:00:00.000Z';
const observation={...scope,value,basis:'source_reported',sourceId:'s1',checkedAt:stamp};
const unchecked={basis:'source_reported',verification:'unchecked',sourceIds:[],checkedAt:null};

test('a model assertion and source reference alone cannot establish support',()=>{
 assert.deepEqual(projectReferenceFact(claim),unchecked);
 assert.deepEqual(projectReferenceFact(claim,[{...observation,checkedAt:null}]),unchecked);
 assert.deepEqual(projectReferenceFact(claim,[{...observation,sourceId:''}]),unchecked);
});
test('support is bound to exact field, identity, date and observation value',()=>{
 assert.deepEqual(projectReferenceFact(claim,[observation]),{
  basis:'source_reported',verification:'supported',sourceIds:['s1'],checkedAt:stamp
 });
 for(const different of [
  {...observation,subjectId:'v2'},
  {...observation,identity:'museum:branch-b'},
  {...observation,field:'duration'},
  {...observation,date:'2026-12-23'}
 ]){assert.deepEqual(projectReferenceFact(claim,[different]),unchecked)}
});
test('contradictory observations cannot be hidden by one matching source',()=>{
 const different={...observation,value:{start:600,end:1020},sourceId:'s2'};
 assert.equal(projectReferenceFact(claim,[different]).verification,'conflicting');
 assert.deepEqual(projectReferenceFact(claim,[observation,different]),{
  basis:'source_reported',verification:'conflicting',sourceIds:['s1','s2'],checkedAt:stamp
 });
});
test('an estimate remains an estimate and unknown does not become supported',()=>{
 for(const basis of ['model_estimate','unknown']){
  assert.deepEqual(projectReferenceFact({...claim,basis},[observation]),{
   basis,verification:'unchecked',sourceIds:[],checkedAt:null
  });
 }
});
test('traveler attribution requires the actual owned context',()=>{
 const fromTraveler={...claim,basis:'traveler'};
 assert.deepEqual(projectReferenceFact(fromTraveler,[observation]),{
  basis:'unknown',verification:'unchecked',sourceIds:[],checkedAt:null
 });
 const owned={...scope,value,basis:'traveler',checkedAt:stamp};
 assert.deepEqual(projectReferenceFact(fromTraveler,[owned]),{
  basis:'traveler',verification:'supported',sourceIds:[],checkedAt:stamp
 });
 assert.equal(projectReferenceFact(fromTraveler,[{...owned,value:{start:600,end:1020}}]).verification,'conflicting');
});
test('unknown value is not promoted; zero is a valid observed value',()=>{
 assert.deepEqual(projectReferenceFact({...claim,value:null},[observation]),unchecked);
 assert.equal(projectReferenceFact({...claim,value:0},[{...observation,value:0}]).verification,'supported');
});
