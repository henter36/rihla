import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareObservedReferenceSnapshot,restoreObservedReferenceSnapshot} from '../server/reference-observed-snapshot.mjs';
import {restoreConditionalReferencePlan} from '../server/reference-draft-snapshot.mjs';
import {projectObservedReferenceView,referenceVisitIdentity} from '../server/reference-observed-view.mjs';
const claim={basis:'source_reported',citations:[{url:'https://unverified.example',quote:'Unverified claim'}]};
const estimate={basis:'model_estimate',citations:[]};
const place={name:'Fixture seasonal market',address:'Fixture street',identity:claim,location:claim};
const visit={id:'v1',title:'Fixture seasonal event',kind:'event',protectedActivityId:null,place,start:810,durationMinutes:135,
 duration:estimate,dateEvidence:claim,hours:claim,openingStart:660,openingEnd:1260,summary:null,price:{amount:20,currency:'EUR'},
 priceEvidence:claim,availability:'reported_available',availabilityEvidence:claim,note:null};
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',city:'Fixture',start:540,end:1140,startPlace:place,endPlace:place,
 visits:[visit],legs:[{id:'l1',fromId:'d1:start',toId:'v1',mode:'walk',durationMinutes:20,duration:estimate},
 {id:'l2',fromId:'v1',toId:'d1:end',mode:'walk',durationMinutes:20,duration:estimate}],preliminaryOptions:[],freeTimeNote:null};
const result={schemaVersion:1,result:'plan',days:[day],question:null};
const stamp='2026-12-11T10:00:00.000Z',now='2026-12-11T11:00:00.000Z';
const source={id:'s1',url:'https://official.example/market',title:'Fixture official source',retrievedAt:stamp};
const observation=(field,value)=>({subjectId:'v1',identity:referenceVisitIdentity(visit),date:day.date,field,value,
 basis:'source_reported',sourceId:'s1',checkedAt:stamp});
const rows=[observation('identity',place.name),observation('location',place.address),observation('date',day.date),
 observation('hours',{start:660,end:1260})];
const project=observations=>projectObservedReferenceView(result,{sources:[source],observations,now}).plan;

test('independent observations preserve seasonal event and original leg order without claiming availability',()=>{
 const original=structuredClone(result),plan=project(rows),v=plan.days[0].visits[0];
 assert.equal(v.kind,'event');
 assert.equal(v.dateEvidence.verification,'supported');
 assert.equal(v.place.identity.verification,'supported');
 assert.equal(v.openingStart,660);
 assert.equal(v.openingEnd,1260);
 assert.equal(v.duration.verification,'unchecked');
 assert.equal(v.price,null);
 assert.equal(v.availability,'unknown');
 assert.equal(plan.readiness,'conditional');
 assert.deepEqual(plan.days[0].legs.map(l=>l.id),['l1','l2']);
 assert.deepEqual(plan.sources,[source]);
 assert.deepEqual(result,original);
 assert.ok(!JSON.stringify(plan).includes('Unverified claim'));
});
test('missing noncritical address or hours evidence leaves date-supported event conditional',()=>{
 const plan=project(rows.filter(r=>['identity','date'].includes(r.field)));
 const v=plan.days[0].visits[0];
 assert.equal(v.kind,'event');
 assert.equal(v.openingStart,null);
 assert.equal(v.hours.verification,'unchecked');
 assert.equal(v.place.location.verification,'unchecked');
});
test('wrong scope, unknown catalog source, future check or missing date cannot support event',()=>{
 for(const patch of [{date:'2026-12-23'},{identity:'another event'},{sourceId:'unknown'},{checkedAt:'2026-12-12T01:00:00.000Z'}]){
  const plan=project(rows.map(r=>r.field==='date'?{...r,...patch}:r));
  assert.equal(plan.days[0].visits.length,0);
  assert.equal(plan.days[0].preliminaryOptions[0].dateEvidence.verification,'unchecked');
  assert.equal(plan.days[0].legs.length,0);
 }
 assert.equal(project([]).days[0].visits.length,0);
});
test('conflicting window does not become a scheduled event even if date is supported',()=>{
 const plan=project([...rows,observation('hours',{start:900,end:1260})]);
 assert.equal(plan.days[0].visits.length,0);
 assert.equal(plan.days[0].preliminaryOptions[0].dateEvidence.verification,'supported');
 assert.equal(plan.issues[0].code,'EVENT_REVIEW_REQUIRED');
});
test('source catalog is validated before evidence projection',()=>{
 assert.throws(()=>projectObservedReferenceView(result,{sources:[{...source,url:'http://fixture.example'}],observations:rows,now}),{code:'REFERENCE_OBSERVATIONS_INVALID'});
 assert.throws(()=>projectObservedReferenceView(result,{sources:[source,source],observations:rows,now}),{code:'REFERENCE_OBSERVATIONS_INVALID'});
});

function observedSnapshot(){
 const input=structuredClone(result);
 Object.assign(input.days[0].legs[0],{departAt:'2026-12-22T12:50:00+01:00',arriveAt:'2026-12-22T13:10:00+01:00',note:null});
 Object.assign(input.days[0].legs[1],{departAt:'2026-12-22T15:45:00+01:00',arriveAt:'2026-12-22T16:05:00+01:00',note:null});
 return prepareObservedReferenceSnapshot(input,{sources:[source],observations:rows,now});
}
test('observed snapshot round trip preserves evidence without changing the existing unchecked snapshot',()=>{
 const snapshot=observedSnapshot(),reopened=restoreObservedReferenceSnapshot(JSON.parse(JSON.stringify(snapshot)));
 assert.deepEqual(reopened,snapshot);
 assert.notEqual(reopened.referencePlan,snapshot.referencePlan);
 assert.equal(reopened.referencePlan.days[0].visits[0].kind,'event');
 assert.deepEqual(reopened.referencePlan.sources,[source]);
 assert.equal(reopened.referencePlan.days[0].visits[0].availability,'unknown');
 assert.throws(()=>restoreConditionalReferencePlan(snapshot.referencePlan),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
});
test('observed snapshot rejects dangling sources, unsupported events and provider claims outside its scope',()=>{
 const invalid=[
  s=>{s.referencePlan.sources=[]},
  s=>{s.referencePlan.sources[0].retrievedAt='2026-12-12T00:00:00.000Z'},
  s=>{s.referencePlan.days[0].visits[0].dateEvidence={basis:'source_reported',verification:'unchecked',sourceIds:[],checkedAt:null}},
  s=>{s.referencePlan.days[0].visits[0].openingStart=900},
  s=>{s.referencePlan.days[0].visits[0].price={amount:20,currency:'EUR'}},
  s=>{s.referencePlan.days[0].visits[0].availability='reported_available'},
  s=>{s.referencePlan.days[0].visits[0].duration={basis:'source_reported',verification:'supported',sourceIds:['s1'],checkedAt:stamp}},
  s=>{s.referencePlan.days[0].visits[0].place.identity.quote='untrusted quote'}
 ];
 for(const mutate of invalid){
  const snapshot=observedSnapshot();mutate(snapshot);
  assert.throws(()=>restoreObservedReferenceSnapshot(snapshot));
 }
});
