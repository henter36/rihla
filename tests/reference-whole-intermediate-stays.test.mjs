import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {calibrationCase} from '../server/reference-whole-calibration-cases.mjs';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {response} from './helpers/reference-whole-model-fixture.mjs';
import {intermediateCapeTownClaims,capeTownRun} from './helpers/intermediate-cape-town.mjs';
const {input}=calibrationCase(capeTownRun),{ownedAppointments}=referenceWholeInput(input);
const project=raw=>projectWholeReferenceJourney({response:response(raw),input,ownedAppointments});
test('selected hotel can occur repeatedly between visits and before airport on checkout day',()=>{
 const raw=intermediateCapeTownClaims(),before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 const days=result.journey.referencePlan.days;
 assert.deepEqual(days[3].legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes]),
  raw.days[3].legs.map(l=>[l.id,l.fromId,l.toId,l.departAt,l.arriveAt,l.durationMinutes]));
 assert.equal(days[5].legs.at(-1).toId,'d6:end');
 assert.equal(result.journey.dayBindings.at(-1).lodgingGroupId,null);
 assert.equal(result.journey.lodging[0].nights.length,5);
 assert.ok(result.journey.travelSegments.every(segment=>segment.departAt===null&&segment.arriveAt===null));
 assert.deepEqual(raw,before);
});
test('multiple unknown endpoints in connected hotel gaps remain null and preserve their durations',()=>{
 const raw=intermediateCapeTownClaims(),day=raw.days[3];
 for(const leg of day.legs.slice(1,3)){leg.departAt=null;leg.arriveAt=null}
 const result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 assert.deepEqual(result.journey.referencePlan.days[3].legs.slice(1,3).map(l=>[l.departAt,l.arriveAt,l.durationMinutes]),[[null,null,45],[null,null,15]]);
});
test('intermediate hotel cannot relax proven order, total window, selected lodging or chain connectivity',()=>{
 const variants=[
  r=>{r.days[3].legs[2].departAt='2027-02-18T12:30:00+02:00';r.days[3].legs[2].arriveAt='2027-02-18T12:45:00+02:00'},
  r=>{const day=r.days[3];for(const leg of day.legs.slice(1,3)){leg.departAt=null;leg.arriveAt=null;leg.durationMinutes=120}},
  r=>{r.journey.lodging[0].chosenOptionId=r.journey.lodging[0].options[1].id},
  r=>{r.days[3].legs[2].fromId='unbound-stop'},
  r=>{r.days[3].legs[2].durationMinutes=null},
  r=>{[r.days[3].legs[1],r.days[3].legs[2]]=[r.days[3].legs[2],r.days[3].legs[1]]},
  r=>{r.days[5].legs[2].departAt='2027-02-20T10:50:00+02:00';r.days[5].legs[2].arriveAt='2027-02-20T11:50:00+02:00'}
 ];
 for(const mutate of variants){const raw=intermediateCapeTownClaims();mutate(raw);assert.equal(project(raw).status,'review_needed')}
});

import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCal05RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
function historicalPair(t,raw=intermediateCapeTownClaims()){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal05-repair-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const env={RIHLA_WHOLE_PILOT_RUN:capeTownRun,RIHLA_CALIBRATION_WEB:capeTownRun,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('provider call')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId:capeTownRun,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL05_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(raw),{env,legacyHotelChains:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,capeTownRun+'.claim.json'),reportPath=join(directory,capeTownRun+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 return {env,claimText,reportText,claimPath,reportPath,options:{directory,claimSha256:sha(claimText),reportSha256:sha(reportText)}};
}
const jobPath='/itineraries/jobs/'+input.requestId,draftPath='/itineraries/'+input.requestId;
async function hostCall(host){
 const base=await host.listen(),token=host.accounts[0].token;
 return async(path,body,status=200)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
test('pinned synthetic CAL05 receipt replays the old review then opens full model, saves, edits and refuses new dispatch',async t=>{
 const pair=historicalPair(t);
 assert.equal(replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env}).result,'review_needed');
 assert.throws(()=>createCal05RepairServer({...pair.options,claimSha256:'f'.repeat(64)}),{code:'CAL05_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal05RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host),health=await call('/health');
 assert.equal(health.liveCalibrationRun,capeTownRun);assert.equal(health.openaiConfigured,false);
 assert.equal((await call(jobPath)).status,'draft_ready');
 await call('/itineraries/jobs',input,403);
 const {journey,trip}=await call(draftPath);
 await call(draftPath+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const path='/trips/'+trip.id,afterSave=await call(path+'/model');
 assert.deepEqual(afterSave.journey,journey);
 const visit=journey.referencePlan.days[3].visits[0];
 const command={baseRevision:2,activityId:visit.id,proposedStart:620};
 const preview=await call(path+'/reference-visit-edit/preview',command);
 await call(path+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(path+'/model');
 assert.equal(edited.revision,3);assert.equal(edited.journey.referencePlan.days[3].visits[0].start,620);
 assert.deepEqual(edited.journey.referencePlan.days[3].legs,journey.referencePlan.days[3].legs);
 assert.deepEqual(edited.journey.referencePlan.days[5],journey.referencePlan.days[5]);
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 await call(path+'/reference-visit-edit/preview',{baseRevision:3,activityId:visit.id,proposedStart:690},422);
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
test('pinned CAL05 with a true hotel-chain conflict stays review-only with no generated request',async t=>{
 const raw=intermediateCapeTownClaims();raw.days[3].legs[2].departAt='2027-02-18T12:30:00+02:00';raw.days[3].legs[2].arriveAt='2027-02-18T12:45:00+02:00';
 const pair=historicalPair(t,raw),host=createCal05RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host);
 assert.equal((await call(jobPath)).status,'unavailable');
 await call(draftPath,undefined,404);
 await call('/itineraries/jobs',input,403);
 assert.equal(host.generationCalls(),0);
});
