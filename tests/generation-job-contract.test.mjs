import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';

const requestId='11111111-1111-4111-8111-111111111111';
const tripId='22222222-2222-4222-8222-222222222222';
const draft={requestId,status:'draft_ready',draftTripId:tripId,draftRevision:2,expiresAt:'2027-01-01T00:30:00Z'};

test('proposed generation job acceptance and status describe only proven states',()=>{
 const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/generation-job.json',import.meta.url),'utf8'));
 assertSchema('GenerationJobActive',example);
 assertSchema('GenerationJobStatus',example);
 assertSchema('GenerationJobActive',{requestId,status:'running',stage:'discovery'});
 assertSchema('GenerationJobStatus',draft);
 assertSchema('GenerationJobStatus',{requestId,status:'saved',savedTripId:tripId});
 for(const status of ['blocked','unknown_outcome','unavailable']){
  assertSchema('GenerationJobStatus',{requestId,status});
  assert.throws(()=>assertSchema('GenerationJobStatus',{requestId,status,draftTripId:tripId}));
 }
 assert.throws(()=>assertSchema('GenerationJobStatus',{requestId,status:'started'}));
 assert.throws(()=>assertSchema('GenerationJobStatus',{requestId,status:'draft_ready'}));
 assert.throws(()=>assertSchema('GenerationJobStatus',{...draft,draftRevision:0}));
 assert.throws(()=>assertSchema('GenerationJobStatus',{requestId,status:'saved'}));
 assert.throws(()=>assertSchema('GenerationJobActive',draft));
 assert.throws(()=>assertSchema('GenerationJobStatus',{requestId,status:'queued',inputFingerprint:'private'}));
});
