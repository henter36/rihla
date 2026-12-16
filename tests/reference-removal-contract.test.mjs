import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('../contracts/'+name,import.meta.url),'utf8');
const contract=read('openapi.yaml');
const fixture=JSON.parse(read('examples/proposed/reference-removal-v3.json'));
const original=JSON.parse(read('examples/proposed/reference-partial-schedule-v3.json'));
const {previewInput,preview,approve,saved,reject,declined,lookup,unknown}=fixture;
function schema(name){
 const prefix='    ReferenceRemoval'+name+'V3Proposed: ';
 return JSON.parse(contract.split('\n').find(line=>line.startsWith(prefix)).slice(prefix.length));
}

test('removal operations remain separate, authenticated proposals with the expected request shapes',()=>{
 for(const [action,input] of [['preview','PreviewInput'],['decide','Decision'],['recover','Lookup']]){
  const start='  "/reference-partial-fixture/removals/'+action+'":\n';
  const operation=contract.split(start)[1].split(/\n(?:  "\/|components:)/)[0];
  assert.match(operation,/^    post:/);
  assert.ok(operation.includes('x-status: "proposed"'));
  assert.ok(operation.includes('- devToken: []'));
  assert.ok(operation.includes('ReferenceRemoval'+input+'V3Proposed'));
  assert.ok(operation.includes('examples/proposed/reference-removal-v3.json'));
  assert.ok(operation.includes('"404":'));
 }
});

test('closed removal inputs exclude client-supplied owner, plan and route data',()=>{
 for(const [name,value] of [['PreviewInput',previewInput],['Decision',approve],['Lookup',lookup]]){
  const shape=schema(name);
  assert.equal(shape.additionalProperties,false);
  assert.deepEqual(Object.keys(shape.properties).sort(),Object.keys(value).sort());
  assert.deepEqual(shape.required.toSorted(),Object.keys(value).sort());
  for(const key of ['ownerId','referencePlan','legs','after','revision']){
   assert.equal(Object.hasOwn(shape.properties,key),false);
  }
 }
 assert.deepEqual(schema('Decision').properties.decision.enum,['approve','reject']);
 assert.equal(schema('PreviewInput').properties.action.const,'remove');
});

test('Madrid removal example changes only the flexible visit and its adjacent legs',()=>{
 const {before,after}=preview;
 assert.equal(previewInput.tripId,original.draft.trip.id);
 assert.equal(previewInput.baseRevision,original.draft.trip.revision+1);
 assert.deepEqual(before,original.draft.referencePlan.days[1]);
 assert.equal(before.id,previewInput.dayId);
 const [garden,market]=before.visits;
 assert.equal(garden.id,previewInput.visitId);
 assert.equal(garden.protectedActivityId,null);
 assert.equal(market.start,810);
 const [gap]=after.legs;
 assert.deepEqual(gap,{id:gap.id,fromId:before.id+':start',toId:market.id,status:'unverified',
  mode:null,departAt:null,arriveAt:null,durationMinutes:null,reason:'missing_leg'});
 assert.deepEqual(after,{...before,transitionStatus:'unverified',visits:[market],legs:[gap,before.legs[2]]});
 assert.equal(preview.unverifiedBefore,1);
 assert.equal(preview.unverifiedAfter,2);
 assert.equal(preview.readiness,'draft');
});

test('alternative outcomes identify the exact decision and never imply a booking',()=>{
 const variants=schema('Receipt').oneOf;
 for(const [request,result,outcome,increment] of [[approve,saved,'saved',1],[reject,declined,'declined',0]]){
  assert.deepEqual(request,{...previewInput,previewId:preview.previewId,decisionId:request.decisionId,decision:request.decision});
  assert.deepEqual(result,{...request,outcome,revision:preview.baseRevision+increment,readiness:'draft',bookingExecuted:false});
  const variant=variants.find(v=>v.properties.outcome.const===outcome);
  assert.equal(variant.properties.decision.const,request.decision);
  assert.equal(variant.additionalProperties,false);
  assert.deepEqual(variant.required.toSorted(),Object.keys(result).sort());
 }
 assert.notEqual(approve.decisionId,reject.decisionId);
 assert.deepEqual(lookup,{tripId:saved.tripId,decisionId:saved.decisionId});
 assert.deepEqual(unknown,{...lookup,outcome:'unknown'});
 assert.equal(schema('Unknown').properties.outcome.const,'unknown');
});

test('preview expiry carries an explicit time zone and decision alternatives cannot cross',()=>{
 assert.equal(schema('Preview').properties.expiresAt.format,'date-time');
 assert.match(preview.expiresAt,/(?:Z|[+-]\d\d:\d\d)$/);
 assert.ok(Number.isFinite(Date.parse(preview.expiresAt)));
 const variants=schema('Receipt').oneOf;
 const pairs=variants.map(v=>[v.properties.decision.const,v.properties.outcome.const]);
 assert.deepEqual(pairs,[['approve','saved'],['reject','declined']]);
 for(const variant of variants){
  assert.equal(variant.properties.bookingExecuted.const,false);
  assert.equal(variant.properties.readiness.const,'draft');
 }
});
