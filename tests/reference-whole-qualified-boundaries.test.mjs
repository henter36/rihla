import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {calibrationCase} from '../server/reference-whole-calibration-cases.mjs';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {response} from './helpers/reference-whole-model-fixture.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';

const run='IST-CAL-08-20270205', {input}=calibrationCase(run);
const {ownedAppointments}=referenceWholeInput(input);
const project=(raw,options={})=>projectWholeReferenceJourney({response:response(raw),input,ownedAppointments,...options});
function qualifiedClaims(){
 const raw=calibrationTestClaims(run);
 for(const day of raw.days){
  for(const leg of day.legs){
   for(const side of ['start','end']){
    if(leg.fromId===day.id+':'+side)leg.fromId=day.id+'-'+side;
    if(leg.toId===day.id+':'+side)leg.toId=day.id+'-'+side;
   }
  }
 }
 return raw;
}
function checkoutClaims(){
 const raw=qualifiedClaims(),day=raw.days.at(-1),hotel=raw.journey.lodging[0].chosenOptionId;
 const leg=day.legs.at(-1),end=leg.toId;
 leg.toId=day.id+'-start';
 day.legs.push({...structuredClone(leg),id:'checkout-terminal',fromId:day.id+'-start',toId:end,
  departAt:null,arriveAt:null,durationMinutes:30});
 return {raw,day,hotel};
}
function endpoints(day){return day.legs.map(l=>[l.fromId,l.toId])}
test('qualified day-local endpoints resolve to the canonical references without changing the itinerary',()=>{
 const raw=qualifiedClaims(),before=structuredClone(raw),actual=project(raw);
 assert.equal(actual.status,'conditional_draft',JSON.stringify(actual.issues??[]));
 assert.deepEqual(actual,project(calibrationTestClaims(run)));
 assert.deepEqual(raw,before);
});
test('qualified checkout start return keeps every model leg and resolves only the connected previous hotel return',()=>{
 const {raw,day,hotel}=checkoutClaims(),before=structuredClone(raw),actual=project(raw);
 assert.equal(actual.status,'conditional_draft',JSON.stringify(actual.issues??[]));
 const final=actual.journey.referencePlan.days.at(-1);
 assert.deepEqual(endpoints(final),[[day.id+':start',day.visits[0].id],[day.visits[0].id,hotel],[hotel,day.id+':end']]);
 assert.deepEqual(final.legs.map(l=>[l.id,l.departAt,l.arriveAt,l.durationMinutes]),day.legs.map(l=>[l.id,l.departAt,l.arriveAt,l.durationMinutes]));
 assert.deepEqual(actual.journey.lodging.map(g=>g.nights),raw.journey.lodging.map(g=>g.nights));
 assert.deepEqual(raw,before);
});
test('the qualified token remains a real visit identifier if it is already occupied by that visit',()=>{
 const raw=calibrationTestClaims(run),day=raw.days[0],id=day.id+'-start';
 day.visits[0].id=id;
 day.legs[0].toId=id;day.legs[1].fromId=id;
 day.legs[1].toId=day.id+'-end';
 const actual=project(raw);
 assert.equal(actual.status,'conditional_draft',JSON.stringify(actual.issues??[]));
 assert.deepEqual(endpoints(actual.journey.referencePlan.days[0]),[[day.id+':start',id],[id,day.id+':end']]);
});
test('foreign day tokens, occupied competing aliases, incomplete paths and actual time conflicts stay review-only',()=>{
 const cases=[
  r=>{r.days[0].legs[0].fromId=r.days[1].id+'-start'},
  r=>{r.days[0].legs[0].id=r.days[0].id+'-start'},
  r=>{r.journey.lodging[0].options[1].id=r.days[0].id+'-end'},
  r=>{r.days[1].legs[0].id=r.days[0].id+'-start'},
  r=>{r.days[0].legs.pop()},
  r=>{r.days[0].legs[0].durationMinutes=300;r.days[0].legs[0].departAt=null;r.days[0].legs[0].arriveAt=null},
  r=>{r.days[0].legs.push({...r.days[0].legs[0],id:'duplicate-start',fromId:r.days[0].id+':start'})}
 ];
 for(const mutate of cases){
  const raw=qualifiedClaims();mutate(raw);const before=structuredClone(raw);
  assert.equal(project(raw).status,'review_needed');
  assert.deepEqual(raw,before);
 }
});
test('qualified return cannot hide an unrelated hotel, disconnected edge or impossible duration',()=>{
 for(const mutate of [
  ({day})=>{day.startPlace.name='Unrelated hotel'},
  ({day})=>{day.legs.at(-1).fromId='other-start'},
  ({day})=>{day.legs.at(-1).durationMinutes=999}
 ]){
  const data=checkoutClaims();mutate(data);
  assert.equal(project(data.raw).status,'review_needed');
 }
});

import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCal08RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';

const sha=text=>createHash('sha256').update(text).digest('hex');
function pinnedPair(t,raw){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal08-repair-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const env={RIHLA_WHOLE_PILOT_RUN:run,RIHLA_CALIBRATION_WEB:run,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('provider call')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId:run,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL08_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(raw),{env,legacyQualifiedBoundaries:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,run+'.claim.json'),reportPath=join(directory,run+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 const options={directory,claimSha256:sha(claimText),reportSha256:sha(reportText)};
 return {env,claimText,reportText,claimPath,reportPath,options,report};
}
async function hostCall(host){
 const base=await host.listen(),token=host.accounts[0].token;
 return async(path,body,status=200)=>{
  const result=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,
   'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await result.json();assert.equal(result.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
const jobPath='/itineraries/jobs/'+input.requestId,draftPath='/itineraries/'+input.requestId;
test('private CAL08 preserves the original historical verdict and permits only pinned local recovery, save and edit',async t=>{
 const {raw}=checkoutClaims(),pair=pinnedPair(t,raw);
 const historical=replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env});
 assert.equal(historical.result,'review_needed');
 assert.deepEqual(historical.projection,pair.report.projected);
 assert.throws(()=>createCal08RepairServer({...pair.options,reportSha256:'f'.repeat(64)}),{code:'CAL08_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal08RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host),health=await call('/health');
 assert.equal(health.liveCalibrationRun,run);assert.equal(health.openaiConfigured,false);
 await call('/itineraries/jobs',input,403);
 assert.equal((await call(jobPath)).status,'draft_ready');
 const {journey,trip}=await call(draftPath);
 assert.equal(journey.referencePlan.days.length,3);
 assert.equal(journey.lodging[0].nights.length,2);
 assert.deepEqual(journey.referencePlan.days.at(-1).legs.map(l=>l.id),raw.days.at(-1).legs.map(l=>l.id));
 assert.equal(journey.referencePlan.days.at(-1).legs.at(-1).departAt,null);
 await call(draftPath+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const path='/trips/'+trip.id,afterSave=await call(path+'/model');
 assert.deepEqual(afterSave.journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:615};
 const preview=await call(path+'/reference-visit-edit/preview',command);
 await call(path+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(path+'/model');
 assert.equal(edited.revision,3);
 assert.equal(edited.journey.referencePlan.days[1].visits[0].start,615);
 assert.deepEqual(edited.journey.referencePlan.days.at(-1),journey.referencePlan.days.at(-1));
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 assert.deepEqual(edited.journey.travelSegments,journey.travelSegments);
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);
 assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
test('pinned CAL08 with impossible transfer remains unavailable, cannot save, and cannot generate',async t=>{
 const {raw,day}=checkoutClaims();day.legs.at(-1).durationMinutes=999;
 const pair=pinnedPair(t,raw),host=createCal08RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host);
 assert.equal((await call(jobPath)).status,'unavailable');
 await call(draftPath,undefined,404);await call('/itineraries/jobs',input,403);
 assert.equal(host.generationCalls(),0);
});
