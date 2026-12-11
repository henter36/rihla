import test from 'node:test';
import assert from 'node:assert/strict';
import {projectReferenceMobilityFixture} from '../server/reference-mobility-fixture.mjs';

const fact={basis:'model_estimate',verification:'unchecked',sourceIds:[],checkedAt:null};
const unknown={...fact,basis:'unknown'};
const place={name:'Synthetic public base',address:null,identity:unknown,location:unknown};
const visit={id:'v1',title:'Synthetic visit',place,kind:'place',protectedActivityId:null,
 start:600,durationMinutes:60,duration:fact,dateEvidence:unknown,hours:unknown,
 openingStart:null,openingEnd:null,summary:null,price:null,priceEvidence:unknown,
 availability:'unknown',availabilityEvidence:unknown,note:null,readiness:'conditional'};
const leg=(id,fromId,toId,mode,departAt,arriveAt)=>({id,fromId,toId,mode,departAt,arriveAt,
 durationMinutes:30,duration:fact,note:null});
const day={id:'d1',date:'2026-12-22',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,
 startPlace:place,endPlace:place,visits:[visit],legs:[
 leg('l1','d1:start','v1','other','2026-12-22T09:00:00+01:00','2026-12-22T09:30:00+01:00'),
 leg('l2','v1','d1:end','walk','2026-12-22T11:00:00+01:00','2026-12-22T11:30:00+01:00')
 ],preliminaryOptions:[],freeTimeNote:null};
const plan={version:1,strategy:'reference_model',days:[day],sources:[],readiness:'conditional',issues:[]};
const cost={amount:8,currency:'EUR',unit:'person',fetchedAt:null};
const proposals=[
 {legId:'l1',mode:'bike',cost,alternatives:[
  {mode:'walk',durationMinutes:75,cost:{...cost,amount:0},note:'Synthetic estimate'},
  {mode:'transit',durationMinutes:null,cost:null,note:null}]},
 {legId:'l2',mode:'walk',cost:null,alternatives:[]}
];
test('mobility fixture preserves schedule and model selection with explicit estimate basis',()=>{
 const result=projectReferenceMobilityFixture(plan,proposals);
 assert.equal(result.plan.version,2);
 assert.deepEqual(result.diagnostics,[]);
 const d=result.plan.days[0],l=d.legs[0];
 assert.deepEqual(d.visits,day.visits);
 assert.deepEqual([d.start,d.end],[540,720]);
 assert.equal(l.mode,'bike');
 assert.equal(l.departAt,day.legs[0].departAt);
 assert.equal(l.arriveAt,day.legs[0].arriveAt);
 assert.equal(l.durationMinutes,30);
 assert.deepEqual(l.cost,cost);
 assert.equal(l.costEvidence.basis,'model_estimate');
 assert.equal(l.alternatives[0].cost.amount,0);
 assert.equal(l.alternatives[1].durationMinutes,null);
 assert.equal(l.alternatives[1].costEvidence.basis,'unknown');
 assert.equal(d.legs[1].cost,null);
 assert.equal(plan.version,1);
 assert.equal(day.legs[0].mode,'other');
});
test('explicit required mode is a diagnostic while preferred mode does not block',()=>{
 assert.deepEqual(projectReferenceMobilityFixture(plan,proposals,{mobility:{kind:'prefer',modes:['car']}}).diagnostics,[]);
 const r=projectReferenceMobilityFixture(plan,proposals,{mobility:{kind:'require',modes:['walk']}});
 assert.deepEqual(r.diagnostics,[{code:'REFERENCE_REQUIRED_MODE_CONFLICT',dayId:'d1',subjectId:'l1'}]);
 assert.equal(r.plan.days[0].legs[0].mode,'bike');
});
test('mobility fixture refuses invented verification, missing legs and conflicting selection',()=>{
 for(const changes of [
  [{...proposals[0],cost:{...cost,fetchedAt:'2026-12-11T12:00:00Z'}},proposals[1]],
  [{...proposals[0],cost:{...cost,amount:-1}},proposals[1]],
  [{...proposals[0],costEvidence:fact},proposals[1]],
  [{...proposals[0],mode:'flight'},proposals[1]],
  [proposals[0]],
  [...proposals,proposals[1]],
  [...proposals,{...proposals[1],legId:'missing'}]
 ]){
  assert.throws(()=>projectReferenceMobilityFixture(plan,changes),{code:'REFERENCE_MOBILITY_FIXTURE_INVALID'});
 }
 assert.throws(()=>projectReferenceMobilityFixture(plan,proposals,{mobility:{kind:'require',modes:[]}}),{code:'REFERENCE_MOBILITY_FIXTURE_INVALID'});
});
