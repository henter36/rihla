import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-fixture-transport.json',import.meta.url),'utf8'));
const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
test('unified fixture transport examples match the existing proposed request, outcome and saved schemas',()=>{
 assertSchema('UnifiedTripRequestProposed',sample.request);
 for(const response of [sample.draftReady,sample.clarification,sample.alreadySaved,sample.unknown,sample.unavailable]){
  assertSchema('UnifiedTripFixtureAttemptProposed',response);
  assert.equal(response.requestId,sample.request.requestId);
 }
 assertSchema('UnifiedTripSaveProposed',sample.save);
 assertSchema('UnifiedTripSavedProposed',sample.saved);
 assertSchema('UnifiedTripFixtureListProposed',sample.list);
 assert.equal(sample.draftReady.outcome.kind,'flexible');
 assert.equal(sample.draftReady.outcome.tripId,null);
 assert.equal(sample.saved.id,sample.draftReady.tripId);
 assert.equal(sample.saved.draftId,sample.save.draftId);
 assert.equal(sample.saved.requestId,sample.request.requestId);
 assert.deepEqual(sample.saved.context,sample.request.context);
 assert.deepEqual(sample.saved.timing,sample.request.timing);
 assert.deepEqual(sample.saved.plan,sample.draftReady.outcome.plan);
 assert.equal(sample.alreadySaved.tripId,sample.saved.id);
 assert.deepEqual(sample.list.trips,[{id:sample.saved.id,revision:sample.saved.revision,kind:sample.saved.kind,destination:sample.saved.context.destination,timing:sample.saved.timing}]);
 assert.ok(!JSON.stringify(sample.saved).includes(sample.request.authorizationRef));
});
test('transport operations are proposals only, not additions to current routes',()=>{
 const blocks=contract.split(/\n(?= {2}"\/)/).filter(block=>block.startsWith('  "/unified-trip-fixture/'));
 assert.equal(blocks.length,5);
 for(const block of blocks){
  assert.match(block,/x-status: "proposed"/);
  assert.match(block,/x-source: "-"/);
  assert.match(block,/اختبار معزول اصطناعي فقط/);
  assert.doesNotMatch(block,/x-status: "current"/);
 }
});

function schema(name){
 const line=contract.split('\n').find(value=>value.startsWith('    '+name+': '));
 assert.ok(line,name);
 return JSON.parse(line.slice(line.indexOf(': ')+2));
}
test('fixture response states permit only their corresponding first-create outcome',()=>{
 const base=schema('UnifiedTripOutcomeProposed'),transport=schema('UnifiedTripFixtureAttemptProposed');
 for(const [status,kind] of [['draft_ready','flexible'],['clarification','clarification']]){
  const expected=structuredClone(base.oneOf.find(s=>s.properties.kind.const===kind));
  expected.properties.tripId={type:'null'};
  assert.deepEqual(transport.oneOf.find(s=>s.properties.status.const===status).properties.outcome,expected);
 }
 for(const invalid of [
  {...sample.draftReady,outcome:sample.clarification.outcome},
  {...sample.clarification,outcome:sample.draftReady.outcome},
  {...sample.draftReady,outcome:{...sample.draftReady.outcome,tripId:sample.saved.id}},
  {...sample.alreadySaved,outcome:sample.draftReady.outcome},
  {...sample.unknown,tripId:sample.saved.id},
  {...sample.clarification,tripId:sample.saved.id}
 ]){
  assert.throws(()=>assertSchema('UnifiedTripFixtureAttemptProposed',invalid));
 }
});

test('all fixture operations have closed, stable errors without echoed request data',()=>{
 const blocks=contract.split(/\n(?= {2}"\/)/).filter(block=>block.startsWith('  "/unified-trip-fixture/'));
 const expected={'400':'INVALID_REQUEST','401':'SESSION_NOT_LIVE','403':'CONTEXT_NOT_AUTHORIZED',
  '404':'NOT_FOUND','409':'REQUEST_CONFLICT','503':'FIXTURE_UNAVAILABLE'};
 for(const block of blocks){
  const responses=block.split('      responses:\n')[1];
  const errors=[...responses.matchAll(/^ {8}"([45]\d\d)":\n {10}description: "[^"\n]+"\n {10}content:\n {12}"application\/json":\n {14}schema:\n {16}(\{.*\})$/gm)];
  assert.deepEqual(errors.map(match=>match[1]),Object.keys(expected));
  for(const [,status,raw] of errors){
   assert.deepEqual(JSON.parse(raw),{type:'object',additionalProperties:false,required:['error'],properties:{error:{const:expected[status]}}});
  }
 }
});
