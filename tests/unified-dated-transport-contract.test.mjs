import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema,assertSchemaFragment} from './contract-response-check.mjs';

const example=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
const source=example('unified-dated-destination'),transport=example('unified-dated-transport');
const old=example('unified-trip-fixture-transport');
const contract=readFileSync(new URL('../contracts/openapi.yaml',import.meta.url),'utf8');
const base='/unified-dated-destination-fixture';
const snapshot='UnifiedDatedDestinationSnapshotProposed';
const stage='UnifiedDatedDestinationFixtureStageProposed';
const save='UnifiedDatedDestinationFixtureSaveProposed';
const list='UnifiedDatedDestinationFixtureListProposed';
const blocks=contract.split(/\n(?= {2}"\/)/).filter(b=>b.startsWith('  "'+base+'/'));
const schema=name=>JSON.parse(contract.split('\n').find(line=>line.startsWith('    '+name+': ')).split(/: (.*)/s)[1]);
function operation(name){
 const block=blocks.find(b=>b.includes('operationId: "'+name+'"'));
 assert.ok(block,name);
 return block;
}
function responseRef(block){
 const response=block.split('        "200":\n')[1].split('        "400":\n')[0];
 return response.match(/\$ref: "#\/components\/schemas\/(\w+)"/)?.[1];
}
test('five independent proposed fixture operations not current or part of previous transport',()=>{
 const expected=[
  ['requests','post','stageDatedDestinationFixture',snapshot],
  ['requests/{requestId}','get','recoverDatedDestinationFixture',snapshot],
  ['save','post','saveDatedDestinationFixture',snapshot],
  ['trips','get','listDatedDestinationsFixture',list],
  ['trips/{tripId}','get','readDatedDestinationFixture',snapshot]
 ];
 assert.equal(blocks.length,expected.length);
 for(const [path,method,name,ref] of expected){
  const block=operation(name);
  assert.ok(block.startsWith('  "'+base+'/'+path+'":\n    '+method+':\n'));
  assert.match(block,/x-status: "proposed"/);
  assert.match(block,/x-source: "-"/);
  assert.match(block,/اختبار معزول اصطناعي فقط/);
  assert.match(block,/security:\n        - devToken: \[\]/);
  assert.equal(responseRef(block),ref);
  if(method==='get'){assert.doesNotMatch(block,/requestBody:/)}
 }
 for(const name of [stage,save,list]){assert.equal(schema(name)['x-status'],'proposed')}
 assert.equal(contract.split(/\n(?= {2}"\/)/).filter(b=>b.startsWith('  "/unified-trip-fixture/')).length,5);
});

test('stage input is identity only; save input is exact first-save command',()=>{
 assertSchema(stage,transport.stage);
 assertSchema(save,transport.save);
 assert.deepEqual(transport.stage,{requestId:source.request.requestId});
 assert.deepEqual(transport.save,source.save);
 assert.match(operation('stageDatedDestinationFixture'),/\$ref: "#\/components\/schemas\/UnifiedDatedDestinationFixtureStageProposed"/);
 assert.match(operation('saveDatedDestinationFixture'),/\$ref: "#\/components\/schemas\/UnifiedDatedDestinationFixtureSaveProposed"/);
 for(const extra of [{ownerId:'other'},{snapshot:source.draft},{authorizationRef:'private'}]){
  assert.throws(()=>assertSchema(stage,{...transport.stage,...extra}));
  assert.throws(()=>assertSchema(save,{...transport.save,...extra}));
 }
 assert.throws(()=>assertSchema(stage,source.request));
 assert.throws(()=>assertSchema(save,{...transport.save,tripId:source.draft.tripId,baseRevision:1}));
 assert.throws(()=>assertSchema(save,{...transport.save,resultRevision:0}));
});

test('successful first save, recovery and read use the same snapshot without changing protected content',()=>{
 assertSchema(snapshot,source.draft);
 assertSchema(snapshot,transport.saved);
 assert.equal(source.draft.status,'preview');
 assert.equal(transport.saved.status,'saved');
 assert.deepEqual(transport.saved,{...source.draft,status:'saved'});
 assert.deepEqual({requestId:transport.saved.requestId,draftId:transport.saved.draftId,resultRevision:transport.saved.revision},
  {requestId:transport.save.requestId,draftId:transport.save.draftId,resultRevision:transport.save.resultRevision});
 assert.equal(transport.saved.journey.outbound.segment,null);
 assert.equal(transport.saved.journey.return.segment,null);
 assert.equal(transport.saved.journey.estimatedTotalCost,null);
 assert.ok(!JSON.stringify(transport.saved).includes(source.request.authorizationRef));
 const recover=operation('recoverDatedDestinationFixture');
 assert.match(recover,/قراءة فقط/);
 assert.match(recover,/status=preview/);
 assert.match(recover,/status=saved/);
 assert.match(recover,/لا تجهيز أو توليد أو تمديد صلاحية أو اعتماد/);
 assert.match(operation('saveDatedDestinationFixture'),/التكرار المطابق يعيد السجل نفسه دون توليد أو كتابة جديدة/);
 assert.match(operation('readDatedDestinationFixture'),/status=saved فقط/);
});

test('My trips list only discloses minimal independently typed saved summary',()=>{
 assertSchema(list,transport.list);
 assertSchema(list,transport.emptyList);
 const s=transport.saved;
 assert.deepEqual(transport.list.trips,[{id:s.tripId,revision:s.revision,kind:s.kind,destination:s.context.destination,timing:s.timing,readiness:s.readiness}]);
 for(const extra of [{messages:[]},{context:s.context},{journey:s.journey},{authorizationRef:'secret'},{ownerId:'other'},{protectedBookingRefs:[]}]){
  assert.throws(()=>assertSchema(list,{trips:[{...transport.list.trips[0],...extra}]}));
 }
 assert.throws(()=>assertSchema(list,{trips:[{...transport.list.trips[0],kind:'dated'}]}));
 assertSchema('UnifiedTripFixtureListProposed',old.list);
 assertSchema('UnifiedTripSavedProposed',old.saved);
 assert.throws(()=>assertSchema('UnifiedTripFixtureListProposed',transport.list));
 assert.throws(()=>assertSchema(list,old.list));
 assert.throws(()=>assertSchema('UnifiedTripSavedProposed',transport.saved));
});

test('closed errors distinguish missing, stale, review and system failure, no echoed request',()=>{
 const expected={'400':'INVALID_REQUEST','401':'SESSION_NOT_LIVE','403':'CONTEXT_NOT_AUTHORIZED',
  '404':'NOT_FOUND','409':'REQUEST_CONFLICT','422':'REVIEW_REQUIRED','503':'FIXTURE_UNAVAILABLE'};
 for(const block of blocks){
  const response=block.split('      responses:\n')[1];
  const errors=[...response.matchAll(/^ {8}"([45]\d\d)":\n {10}description: "[^"\n]+"\n {10}content:\n {12}"application\/json":\n {14}schema:\n {16}(\{.*\})$/gm)];
  assert.deepEqual(errors.map(m=>m[1]),Object.keys(expected));
  for(const [,status,raw] of errors){
   const fragment=JSON.parse(raw),code=expected[status];
   assert.deepEqual(fragment,{type:'object',additionalProperties:false,required:['error'],properties:{error:{const:code}}});
   assertSchemaFragment(fragment,{error:code});
   assert.throws(()=>assertSchemaFragment(fragment,{error:code,request:source.request}));
  }
 }
});
