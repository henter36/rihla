import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {prepareWholeReferenceDraft} from '../server/reference-whole-journey-snapshot.mjs';
import {wholeReferencePilotPlan,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {selectWholePilot} from '../server/reference-whole-pilot-selection.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {rawPlan,response,ex} from './helpers/reference-whole-model-fixture.mjs';

const context={input:ex.input,ownedAppointments:[]};
const project=(raw,settings={})=>projectWholeReferenceJourney({response:response(raw),...context,...settings});
function missing(){
 const raw=rawPlan(),day=raw.days[1],visit=day.visits[0];
 visit.durationMinutes=60;
 day.visits.push({...structuredClone(visit),id:'d2-v2',start:900});
 day.legs[0].fromId='m1-a';
 Object.assign(day.legs[1],{fromId:'d2-v2',toId:'m1-a'});
 return raw;
}
const issuesFor=(result,dayId)=>[...(result.issues??[]),...(result.pending??[])].filter(i=>i.dayId===dayId);
const legFields=legs=>legs.map(({id,fromId,toId,departAt,arriveAt,durationMinutes})=>({id,fromId,toId,departAt,arriveAt,durationMinutes}));
test('only the absent middle transfer is reported when both selected hotel boundaries are explicit and sound',()=>{
 const raw=missing(),before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'review_needed');
 assert.deepEqual(issuesFor(result,'d2'),[{code:'LEG_MISSING',dayId:'d2',subjectId:'d2-v2'}]);
 const day=result.candidate.referencePlan.days[1];
 assert.deepEqual(legFields(day.legs),legFields(raw.days[1].legs).map((leg,i)=>i===0?{...leg,fromId:'d2:start'}:{...leg,toId:'d2:end'}));
 assert.deepEqual(raw,before);
 assert.throws(()=>prepareWholeReferenceDraft({tripId:ex.draft.trip.id,revision:1,journey:result.candidate,context}));
});
test('missing first or last transfer retains diagnosis for that gap without fabricating an endpoint',()=>{
 for(const [index,missingTarget] of [[0,'d2-v1'],[2,'d2:end']]){
  const raw=missing(),day=raw.days[1],leg=day.legs[0];
  const middle={...leg,id:'d2-middle',fromId:'d2-v1',toId:'d2-v2',departAt:null,arriveAt:null,durationMinutes:30};
  day.legs.splice(1,0,middle);day.legs.splice(index,1);
  const result=project(raw);
  assert.equal(result.status,'review_needed');
  assert.deepEqual(issuesFor(result,'d2'),[
   {code:'LEG_MISSING',dayId:'d2',subjectId:missingTarget},
   {code:'WHOLE_DAILY_TRANSPORT_UNKNOWN',dayId:'d2',subjectId:'d2-middle'}]);
  assert.equal(result.candidate.referencePlan.days[1].legs.length,2);
 }
});
test('incomplete malformed or conflicting chains retain their review diagnostics and are not promoted',()=>{
 const mutations=[
  r=>{r.days[1].startPlace.name='Different place'},
  r=>{r.journey.lodging[0].chosenOptionId='m1-b'},
  r=>{r.days[1].legs.reverse()},
  r=>{r.days[1].legs.push({...r.days[1].legs[0],id:'duplicate-boundary'})},
  r=>{r.days[1].legs[0].durationMinutes=999;r.days[1].legs[0].departAt=null;r.days[1].legs[0].arriveAt=null},
  r=>{r.days[1].legs[0].toId='unbound'},
  r=>{r.days[1].legs[0].toId='m1-a'}
 ];
 for(const mutate of mutations){
  const raw=missing();mutate(raw);
  const result=project(raw);assert.equal(result.status,'review_needed');
  assert.ok(issuesFor(result,'d2').some(i=>i.code==='LEG_ADJACENCY_REVIEW'));
 }
});
test('historical review is reproduced exactly while current diagnosis removes false extra issues',()=>{
 const raw=missing(),env={RIHLA_PLAN_MODEL:'sample-model'},plan=wholeReferencePilotPlan(env);
 const requestFingerprint=createHash('sha256').update(JSON.stringify(plan.requestBody)).digest('hex');
 const claim={runId:selectWholePilot(env).runId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'injected_test',status:'started',providerExecution:'unknown'};
 const captured=wholeReferencePilotReport(response(raw),{env,legacyIncompleteBoundaries:true});
 assert.equal(captured.result,'review_needed');
 assert.equal(issuesFor(captured.projected,'d2').filter(i=>i.code==='LEG_ADJACENCY_REVIEW').length,2);
 const current=wholeReferencePilotReport(response(raw),{env});
 assert.equal(current.result,'review_needed');
 assert.deepEqual(issuesFor(current.projected,'d2'),[{code:'LEG_MISSING',dayId:'d2',subjectId:'d2-v2'}]);
 const report={...claim,...captured,status:'reported',providerExecution:'response_returned'};
 const replay=replayWholeReferencePilot(JSON.stringify(claim),JSON.stringify(report),{env});
 assert.equal(replay.result,'review_needed');assert.deepEqual(replay.projection,captured.projected);
 assert.deepEqual(replay.metrics,captured.metrics);
});
