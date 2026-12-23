import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrationCase,calibrationRunIds} from '../server/reference-whole-calibration-cases.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {response,rawPlan,ex} from './helpers/reference-whole-model-fixture.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';

const parisRun='PAR-CAL-06-20270202';
const {input}=calibrationCase(parisRun),{ownedAppointments}=referenceWholeInput(input);
function paris(){
 const raw=calibrationTestClaims(parisRun),day=raw.days.at(-1),group=raw.journey.lodging[0];
 raw.journey.dayBindings.at(-1).lodgingGroupId=group.id;
 // Synthetic compound estimate: retain the model's wording and all timing.
 Object.assign(day.legs.at(-1),{mode:'rail',durationMinutes:90,departAt:null,arriveAt:null,
  note:'Estimation globale: bagages, accès et train — synthetic'});
 for(const segment of raw.journey.travelSegments){
  Object.assign(segment,{departAt:null,arriveAt:null,durationMinutes:null,timing:{basis:'unknown',citations:[]},
   duration:{basis:'unknown',citations:[]}});
 }
 return raw;
}
const project=(raw,settings={})=>projectWholeReferenceJourney({response:response(raw),input,ownedAppointments,...settings});
const hasBindingIssue=result=>result.issues?.some(item=>item.code==='WHOLE_DAY_LODGING_BINDING_INVALID');
test('checkout binding retains the original previous-night group, four nights, protected appointment and compound estimate',()=>{
 const raw=paris(),before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 const j=result.journey,day=j.referencePlan.days.at(-1),claimed=raw.days.at(-1);
 assert.deepEqual(j.dayBindings,raw.journey.dayBindings);
 assert.deepEqual(j.lodging[0].nights,raw.journey.lodging[0].nights);assert.equal(j.lodging[0].nights.length,4);
 assert.deepEqual(day.legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes,l.note]),
  claimed.legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes,l.note]));
 assert.deepEqual(j.referencePlan.days.flatMap(d=>d.visits.filter(v=>v.kind==='protected').map(v=>[v.start,v.durationMinutes])),[[840,120]]);
 assert.deepEqual(raw,before);
});
test('checkout may explicitly return to the selected hotel for luggage even when starting elsewhere',()=>{
 const raw=paris(),day=raw.days.at(-1),group=raw.journey.lodging[0],leg=day.legs.at(-1);
 day.startPlace.name='Elsewhere — synthetic';
 day.legs.splice(1,1,{...leg,id:'luggage-in',toId:group.chosenOptionId,durationMinutes:15},
  {...leg,id:'luggage-out',fromId:group.chosenOptionId});
 const result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 assert.deepEqual(result.journey.referencePlan.days.at(-1).legs.map(l=>l.id),day.legs.map(l=>l.id));
});
test('multi-city checkout retains the group for the correct last stop, without adding a night',()=>{
 const raw=rawPlan();raw.journey.dayBindings.at(-1).lodgingGroupId='s1';
 const result=projectWholeReferenceJourney({response:response(raw),input:ex.input,ownedAppointments:[]});
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 assert.deepEqual(result.journey.dayBindings,raw.journey.dayBindings);
 assert.deepEqual(result.journey.lodging.map(g=>g.nights),raw.journey.lodging.map(g=>g.nights));
});
function changeHotel(raw){
 const group=raw.journey.lodging[0],day=raw.days.at(-2),last=raw.days.at(-1);
 const other={...structuredClone(group),id:'last-hotel',nights:[group.nights.pop()],chosenOptionId:'last-selected'};
 other.options[0].id='last-selected';other.options[0].name='Last hotel — synthetic';
 other.options[1].id='last-other';raw.journey.lodging.push(other);
 raw.journey.dayBindings.at(-2).lodgingGroupId=other.id;
 raw.journey.dayBindings.at(-1).lodgingGroupId=other.id;
 day.endPlace.name=other.options[0].name;last.startPlace.name=other.options[0].name;
 return other;
}
test('changing hotels uses the last selected group, not the earlier hotel or an invented night',()=>{
 const raw=paris(),other=changeHotel(raw),actual=project(raw);
 assert.equal(actual.status,'conditional_draft',JSON.stringify(actual.issues??[]));
 assert.equal(actual.journey.dayBindings.at(-1).lodgingGroupId,other.id);
 assert.deepEqual(actual.journey.lodging.map(g=>g.nights),raw.journey.lodging.map(g=>g.nights));
 raw.journey.dayBindings.at(-1).lodgingGroupId=raw.journey.lodging[0].id;
 assert.ok(hasBindingIssue(project(raw)));
});
test('checkout reference rejects stale, unselected, wrong, missing, conflicting or ambiguous lodging',()=>{
 const variants=[
  r=>{r.journey.lodging[0].nights.pop()},
  r=>{r.journey.lodging[0].chosenOptionId=null},
  r=>{r.journey.lodging[0].chosenOptionId='m1-b'},
  r=>{r.journey.dayBindings.at(-1).lodgingGroupId='unknown'},
  r=>{r.journey.dayBindings.at(-2).lodgingGroupId=null},
  r=>{r.journey.lodging[0].stopId='other'},
  r=>{r.days.at(-1).startPlace.name='Wrong hotel'},
  r=>{r.days.at(-1).startPlace.address='Wrong';r.journey.lodging[0].options[0].address='Known'},
  r=>{r.journey.lodging[0].options[1].id=r.journey.lodging[0].chosenOptionId},
  r=>{r.journey.dayBindings.push(structuredClone(r.journey.dayBindings.at(-2)))},
  r=>{changeHotel(r);r.journey.dayBindings.at(-2).lodgingGroupId='m1'}
 ];
 for(const mutate of variants){const raw=paris();mutate(raw);assert.ok(hasBindingIssue(project(raw)),JSON.stringify(project(raw).issues))}
});
test('a legitimate checkout reference never waives duration or fixed-appointment conflicts',()=>{
 for(const mutate of [r=>{r.days.at(-1).legs.at(-1).durationMinutes=999},
  r=>{r.days.flatMap(d=>d.visits).find(v=>v.kind==='protected').start+=15}]){
  const raw=paris();mutate(raw);assert.equal(project(raw).status,'review_needed');
 }
});
test('all other calibration departure days can refer to the prior hotel without counting another night',()=>{
 for(const run of calibrationRunIds.filter(id=>id!==parisRun).slice(1)){
  const raw=calibrationTestClaims(run),row=calibrationCase(run),binding=raw.journey.dayBindings.find(b=>b.lodgingGroupId===null&&b.stopId!=='origin');
  binding.lodgingGroupId=raw.journey.lodging[0].id;
  const result=projectWholeReferenceJourney({response:response(raw),input:row.input,ownedAppointments:referenceWholeInput(row.input).ownedAppointments});
  assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
  assert.deepEqual(result.journey.dayBindings,raw.journey.dayBindings);
 }
});

import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCal06RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
function pinnedPair(t,raw=paris()){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal06-repair-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const env={RIHLA_WHOLE_PILOT_RUN:parisRun,RIHLA_CALIBRATION_WEB:parisRun,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('provider call')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId:parisRun,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL06_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(raw),{env,legacyCheckoutBinding:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,parisRun+'.claim.json'),reportPath=join(directory,parisRun+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 const options={directory,claimSha256:sha(claimText),reportSha256:sha(reportText)};
 return {env,claimText,reportText,claimPath,reportPath,options,report};
}
async function hostCall(host){
 const base=await host.listen(),token=host.accounts[0].token;
 return async(path,body,status=200)=>{
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await response.json();assert.equal(response.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
const jobPath='/itineraries/jobs/'+input.requestId,draftPath='/itineraries/'+input.requestId;
test('private CAL06 repair reproduces historical review, then exposes the complete pinned draft without dispatch',async t=>{
 const pair=pinnedPair(t);
 assert.deepEqual(pair.report.projected.issues.map(i=>i.code),['WHOLE_DAY_LODGING_BINDING_INVALID']);
 const historical=replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env});
 assert.equal(historical.result,'review_needed');assert.deepEqual(historical.projection,pair.report.projected);
 assert.throws(()=>createCal06RepairServer({...pair.options,claimSha256:'f'.repeat(64)}),{code:'CAL06_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal06RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host),health=await call('/health');
 assert.equal(health.liveCalibrationRun,parisRun);assert.equal(health.openaiConfigured,false);
 await call('/itineraries/jobs',input,403);
 assert.equal((await call(jobPath)).status,'draft_ready');
 const {journey,trip}=await call(draftPath);
 assert.equal(journey.lodging[0].nights.length,4);assert.equal(journey.dayBindings.at(-1).lodgingGroupId,journey.lodging[0].id);
 await call(draftPath+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const path='/trips/'+trip.id,afterSave=await call(path+'/model');
 assert.deepEqual(afterSave.journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:615};
 const preview=await call(path+'/reference-visit-edit/preview',command);
 await call(path+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(path+'/model');
 assert.equal(edited.revision,3);assert.equal(edited.journey.referencePlan.days[1].visits[0].start,615);
 assert.deepEqual(edited.journey.referencePlan.days.at(-1),journey.referencePlan.days.at(-1));
 assert.deepEqual(edited.journey.lodging,journey.lodging);assert.deepEqual(edited.journey.dayBindings,journey.dayBindings);
 assert.deepEqual(edited.journey.referencePlan.days[2].visits.filter(v=>v.kind==='protected'),journey.referencePlan.days[2].visits.filter(v=>v.kind==='protected'));
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
test('pinned but genuinely invalid CAL06 remains unavailable and has no save or dispatch capability',async t=>{
 const raw=paris();raw.days.at(-1).legs.at(-1).durationMinutes=999;
 const pair=pinnedPair(t,raw),host=createCal06RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host);assert.equal((await call(jobPath)).status,'unavailable');
 await call(draftPath,undefined,404);await call('/itineraries/jobs',input,403);
 assert.equal(host.generationCalls(),0);
});
