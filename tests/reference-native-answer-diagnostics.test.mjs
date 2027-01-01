import test from 'node:test';
import assert from 'node:assert/strict';
import {travelerAnswerTaskDefinition} from '../server/reference-traveler-answer-definition.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {summarizeGeneralReadback} from '../scripts/research-general-readback-diagnostics.mjs';

const context={destination:'PRIVATE DESTINATION',origin:'PRIVATE ORIGIN',startDate:'2027-06-01',endDate:'2027-06-03',
 planning:{zone:'Europe/Madrid'},travelers:{adults:2,children:0},travelerScenario:{returnCity:'PRIVATE ORIGIN'}};
const {format,task,strategy,version,fingerprint}=travelerAnswerTaskDefinition();
const snapshot={taskIdentity:{task,strategy,version,fingerprint},context};
const wrap=answer=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
const evidence={claim:'PRIVATE CLAIM',basis:'published',url:'https://example.invalid/private-source',excerpt:'PRIVATE EXCERPT',observedAt:'2026-12-01'};
function fixture(input=context){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format},input:JSON.stringify(input)});
 return JSON.parse(raw.output[0].content[0].text);
}
test('native readback reports the actual options, unknowns, source claims and unchanged original fields',()=>{
 const answer=fixture();
 answer.outbound.recommended.evidence=[evidence];
 answer.outbound.alternatives[0].price={amount:98765,currency:'SAR',unit:'person',basis:'estimate',observedAt:null,evidence:[]};
 answer.lodging[0].options[0].pricePerNight={amount:76543,currency:'EUR',unit:'room',basis:'published',observedAt:'2026-12-01',evidence:[evidence]};
 const day=answer.days[0];
 day.schedule[0].price={amount:0,currency:'EUR',unit:'person',basis:'published',observedAt:'2026-12-01',evidence:[]};
 day.optionalIdeas.push({...day.schedule[0],title:'PRIVATE IDEA',start:null,end:null,
  price:{amount:32123,currency:'EUR',unit:'person',basis:'estimate',observedAt:null,evidence:[]},evidence:[{...evidence,basis:'unknown',url:null}]});
 const raw=wrap(answer),before=structuredClone(raw),report=summarizeGeneralReadback(snapshot,raw);
 assert.equal(report.canSaveDraft,true);
 assert.equal(report.content.originalFieldsPreserved,true);
 assert.deepEqual(report.content.travel.outbound,{segmentProvided:true,options:2,alternatives:1,flightOptions:2,
  pricesProvided:1,pricesUnknown:1,pricesZero:0,pricesWithoutObservedAt:1,departuresUnknown:2,arrivalsUnknown:2,durationsUnknown:2});
 assert.equal(report.content.travel.return.options,2);
 assert.deepEqual(report.content.lodging,{groups:1,options:2,groupsWithoutOptions:0,pricesProvided:1,pricesUnknown:1,pricesZero:0,
  pricesWithoutObservedAt:0,addressesUnknown:2});
 assert.equal(report.content.program.entries,3);
 assert.equal(report.content.program.optionalIdeas,1);
 assert.equal(report.content.program.reportedUnknowns,1);
 assert.deepEqual(report.content.program.scheduledPrices,{pricesProvided:1,pricesUnknown:2,pricesZero:1,pricesWithoutObservedAt:0});
 assert.deepEqual(report.content.program.optionalPrices,{pricesProvided:1,pricesUnknown:0,pricesZero:0,pricesWithoutObservedAt:1});
 assert.deepEqual(report.content.evidence,{claims:3,withSource:2,publishedWithoutSource:0,unknown:1});
 assert.deepEqual(raw,before);
 assert.doesNotMatch(JSON.stringify(report),/PRIVATE|private-source|98765|76543|32123|2027-06|2026-12/);
});
test('native readback leaves absent travel and lodging unknown without creating a new blocker',()=>{
 const answer=fixture({destination:'PRIVATE DESTINATION'}),report=summarizeGeneralReadback(snapshot,wrap(answer));
 assert.equal(report.canSaveDraft,true);
 assert.equal(report.content.originalFieldsPreserved,true);
 assert.equal(report.content.travel.outbound.segmentProvided,false);
 assert.equal(report.content.travel.return.options,0);
 assert.deepEqual(report.content.travel.intercity,[]);
 assert.equal(report.content.lodging.groups,0);
 assert.equal(report.content.program.entries,0);
 assert.equal(report.content.evidence.claims,0);
});
test('projection comparison accepts generated fields but detects a missing, changed or reordered original value',async()=>{
 const {nativeAnswerContentDiagnostics}=await import('../scripts/research-native-answer-diagnostics.mjs');
 const answer=fixture(),{view}=projectTravelerAnswer(answer,context);
 assert.equal(nativeAnswerContentDiagnostics(answer,view).originalFieldsPreserved,true);
 const variants=[v=>delete v.outbound.alternatives[0].carrier,
  v=>{v.lodging[0].options[0].pricePerNight={amount:123}},
  v=>v.days.reverse(),v=>v.outbound.alternatives.pop(),v=>{v.days[0].schedule[0].price={amount:0}}];
 for(const change of variants){
  const damaged=structuredClone(view);
  change(damaged);
  assert.equal(nativeAnswerContentDiagnostics(answer,damaged).originalFieldsPreserved,false);
 }
});
