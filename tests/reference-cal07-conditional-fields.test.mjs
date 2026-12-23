import test from 'node:test';
import assert from 'node:assert/strict';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {prepareWholeReferenceDraft} from '../server/reference-whole-journey-snapshot.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {ex,rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';
import {calibrationCase} from '../server/reference-whole-calibration-cases.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';

const project=(raw,input=ex.input,opts={})=>projectWholeReferenceJourney({
 response:response(raw),input,ownedAppointments:referenceWholeInput(input).ownedAppointments,...opts
});
const codes=result=>result.issues?.map(x=>x.code)??[];
const unknown={basis:'unknown',citations:[]};
test('a known-mode transfer with all timing unresolved remains a conditional journey, not an invented duration',()=>{
 const raw=rawPlan(),leg=raw.days[0].legs[0];
 Object.assign(leg,{departAt:null,arriveAt:null,durationMinutes:null,duration:unknown});
 const before=structuredClone(raw),p=project(raw);
 assert.equal(p.status,'conditional_draft',JSON.stringify(p.issues));
 assert.ok(p.pending.some(x=>x.subjectId===leg.id&&x.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'));
 const projected=p.journey.referencePlan.days[0].legs[0];
 assert.deepEqual([projected.departAt,projected.arriveAt,projected.durationMinutes],[null,null,null]);
 assert.deepEqual(raw,before);
 assert.equal(project(raw,ex.input,{legacyCal07:true}).status,'review_needed');
});
test('an event with independently unverified date and hours retains the original event and both legs',()=>{
 const raw=rawPlan(),day=raw.days[0],visit=day.visits[0];
 visit.kind='event';visit.dateEvidence={basis:'source_reported',citations:[{url:'https://museum.example/event',quote:'Unverified quoted date'}]};
 visit.hours=unknown;
 const result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const projected=result.journey.referencePlan.days[0];
 assert.equal(projected.visits[0].kind,'event');
 assert.deepEqual(projected.legs.map(x=>x.id),day.legs.map(x=>x.id));
 assert.equal(projected.visits[0].dateEvidence.verification,'unchecked');
 assert.equal(projected.visits[0].hours.basis,'unknown');
 assert.equal(projected.visits[0].availability,'unknown');
 assert.equal(projected.visits[0].readiness,'conditional');
 assert.equal(projected.preliminaryOptions.length,day.preliminaryOptions.length);
 assert.ok(result.pending.some(x=>x.code==='WHOLE_DAILY_EVENT_UNVERIFIED'&&x.subjectId===visit.id));
 const historical=project(raw,ex.input,{legacyCal07:true});
 assert.equal(historical.status,'review_needed');assert.ok(codes(historical).includes('WHOLE_DAILY_EVENT_REVIEW'));
 assert.equal(historical.candidate.referencePlan.days[0].visits.length,0);
});
test('unknown timing does not waive missing leg, unknown mode or real overlap',()=>{
 for(const change of [r=>r.days[0].legs.shift(),r=>{r.days[0].legs[0].mode=null},
  r=>{r.days[0].legs[0].arriveAt='2026-12-22T15:30:00+01:00'}]){
  const raw=rawPlan();Object.assign(raw.days[0].legs[0],{departAt:null,arriveAt:null,durationMinutes:null,duration:unknown});
  change(raw);assert.equal(project(raw).status,'review_needed');
 }
});
test('the actual night spent at the base after a verified same-day return remains the next morning anchor',()=>{
 const run='TYO-CAL-07-20270318',raw=calibrationTestClaims(run),{input}=calibrationCase(run);
 const j=raw.journey,group=j.lodging[0],hotel=group.chosenOptionId,old=raw.days[2],away=raw.days[5],day=raw.days[6];
 old.city=j.stops[0].city;old.startPlace=structuredClone(raw.days[1].startPlace);old.endPlace=structuredClone(raw.days[1].endPlace);
 j.dayBindings[2].stopId=j.stops[0].id;
 away.city=j.stops[1].city;away.startPlace=structuredClone(j.travelSegments[1].toPlace);away.endPlace=structuredClone(away.startPlace);
 j.stops[1].arrivalDate=away.date;j.stops[1].departureDate=away.date;j.dayBindings[5].stopId=j.stops[1].id;
 j.dayBindings[6].lodgingGroupId=group.id;
 const leg=day.legs.at(-1);day.legs.splice(-1,1,{...leg,id:'to-hotel',toId:hotel,departAt:null,arriveAt:null,durationMinutes:10},
 {...leg,fromId:hotel,departAt:null,arriveAt:null,durationMinutes:10});
 const result=project(raw,input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 assert.deepEqual(result.journey.lodging[0].nights,group.nights);
});

function fullExcursion(){
 const run='TYO-CAL-07-20270318',raw=calibrationTestClaims(run),{input}=calibrationCase(run);
 const j=raw.journey,day=raw.days[2],[out,back]=j.travelSegments.slice(1,3),v=day.visits[0],template=day.legs[0];
 const at=clock=>day.date+'T'+clock+':00+09:00';
 day.start=540;day.end=1020;v.start=660;v.durationMinutes=60;
 day.startPlace=structuredClone(raw.days[1].startPlace);day.endPlace=structuredClone(day.startPlace);
 Object.assign(out,{departAt:at('09:15'),arriveAt:at('10:15'),durationMinutes:60});
 Object.assign(back,{departAt:at('15:30'),arriveAt:at('16:30'),durationMinutes:60});
 const leg=(id,fromId,toId,depart,arrive,durationMinutes)=>({...template,id,fromId,toId,departAt:at(depart),arriveAt:at(arrive),durationMinutes});
 day.legs=[
  leg('to-out',day.id+':start',out.id+':from','09:00','09:10',10),
  leg('from-out',out.id+':to',v.id,'10:15','10:30',15),
  leg('to-back',v.id,back.id+':from','15:00','15:10',10),
  leg('from-back',back.id+':to',day.id+':end','16:30','16:45',15)
 ];
 return {raw,input,day,out,back};
}
test('full-day excursion uses explicit main segment endpoint IDs and retains each original leg exactly once',()=>{
 const {raw,input,day}=fullExcursion(),before=structuredClone(raw),result=project(raw,input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const j=result.journey;assert.deepEqual(j.referencePlan.days[2].legs.map(l=>l.id),day.legs.map(l=>l.id));
 assert.deepEqual(j.travelSegments.map(s=>s.id),raw.journey.travelSegments.map(s=>s.id));
 assert.deepEqual(raw,before);
 const snapshot=prepareWholeReferenceDraft({tripId:input.requestId,revision:1,journey:j,
  context:{input,ownedAppointments:referenceWholeInput(input).ownedAppointments}});
 assert.deepEqual(snapshot.journey,j);
});
test('full-day main segment anchor errors and timing overlaps cannot pass',()=>{
 for(const alter of [
  x=>{x.day.legs[1].fromId='wrong-station'},
  x=>{x.day.legs[0].toId=x.back.id+':from'},
  x=>{x.day.legs[1].departAt=x.day.date+'T10:05:00+09:00';x.day.legs[1].durationMinutes=25},
  x=>{x.day.legs.reverse()},
  x=>{x.day.visits[0].start=590},
  x=>{x.day.legs[1].id=x.out.id}
 ]){
  const x=fullExcursion();alter(x);assert.equal(project(x.raw,x.input).status,'review_needed');
 }
});

import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createCal07RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';
const sha=text=>createHash('sha256').update(text).digest('hex');
function paired(t,{raw,input}){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal07-repair-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const runId='TYO-CAL-07-20270318';
 const env={RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('provider call')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL07_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(raw),{env,legacyIncompleteBoundaries:true,legacyCal07:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,runId+'.claim.json'),reportPath=join(directory,runId+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 return {env,claimText,reportText,claimPath,reportPath,report,options:{directory,claimSha256:sha(claimText),reportSha256:sha(reportText)}};
}
async function hostCall(host){
 const base=await host.listen(),token=host.accounts[0].token;
 return async(path,body,status=200)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
test('pinned CAL07 historical review is exact and private recovery saves, opens, edits and reads back with no dispatch',async t=>{
 const x=fullExcursion(),{raw,input}=x;
 raw.days[3].visits[0].kind='event';
 const origin=raw.days.at(-1),leg=raw.days[1].legs[0];
 origin.legs=[{...leg,id:'origin-pending',fromId:origin.id+':start',toId:origin.id+':end',departAt:null,arriveAt:null,durationMinutes:null,duration:unknown}];
 const pair=paired(t,x);
 assert.deepEqual(replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env}).projection,pair.report.projected);
 assert.throws(()=>createCal07RepairServer({...pair.options,claimSha256:'f'.repeat(64)}),{code:'CAL07_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal07RepairServer(pair.options);t.after(()=>host.close());const call=await hostCall(host);
 assert.equal((await call('/health')).openaiConfigured,false);await call('/itineraries/jobs',input,403);
 const path='/itineraries/'+input.requestId;
 assert.equal((await call('/itineraries/jobs/'+input.requestId)).status,'draft_ready');
 const {journey,trip}=await call(path);
 assert.equal(journey.referencePlan.days[3].visits[0].kind,'event');
 assert.equal(journey.referencePlan.days.at(-1).legs[0].durationMinutes,null);
 await call(path+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const saved='/trips/'+trip.id,after=await call(saved+'/model');assert.deepEqual(after.journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:visit.start+15};
 const preview=await call(saved+'/reference-visit-edit/preview',command);
 await call(saved+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(saved+'/model');assert.equal(edited.revision,3);
 assert.deepEqual(edited.journey.travelSegments,journey.travelSegments);
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 assert.deepEqual(edited.journey.referencePlan.days.slice(2),journey.referencePlan.days.slice(2));
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
test('a pinned real contradiction remains unavailable and cannot be saved or dispatched',async t=>{
 const x=fullExcursion();x.day.legs[1].fromId='wrong-station';
 const pair=paired(t,x),host=createCal07RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host);assert.equal((await call('/itineraries/jobs/'+x.input.requestId)).status,'unavailable');
 await call('/itineraries/jobs',x.input,403);assert.equal(host.generationCalls(),0);
});
