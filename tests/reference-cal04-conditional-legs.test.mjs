import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrationCase,calibrationRunIds} from '../server/reference-whole-calibration-cases.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {restoreConditionalReferencePlan,restoreWholeConditionalReferencePlan} from '../server/reference-draft-snapshot.mjs';
import {createCal04RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';
import {createHash} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {calibrationTestClaims,createCalibrationCaseTest} from './helpers/traveler-calibration-cases.mjs';

const runId=calibrationRunIds[0],{input}=calibrationCase(runId);
const {ownedAppointments}=referenceWholeInput(input);
function claims({alias=true,partial=true}={}){
 const result=calibrationTestClaims(runId);
 if(alias)result.days[0].legs[0].fromId='start';
 if(partial){
  const day=result.days.at(-1);
  // Synthetic departure-only day: a proposed taxi, a genuine duration,
  // and no selected flight time. Do not infer a visit or timestamp.
  day.visits=[];
  day.legs=[{...day.legs.at(-1),fromId:'start',toId:'end',mode:'taxi',
   durationMinutes:35,departAt:null,arriveAt:null}];
 }
 return result;
}
function response(value){
 const {task,strategy,version,fingerprint}=referenceWholeTaskDefinition();
 return {identity:{task,strategy,version,fingerprint},raw:{status:'completed',
  output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]}};
}
function project(value){return projectWholeReferenceJourney({response:response(value),input,ownedAppointments})}
function accepted(value){
 const result=project(value);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
 return result.journey;
}
test('CAL-04 normalizes only the selected airport–hotel–first visit boundary alias',()=>{
 const value=claims({partial:false}),original=structuredClone(value);
 const journey=accepted(value),actual=journey.referencePlan.days[0];
 assert.equal(actual.legs[0].fromId,actual.id+':start');
 assert.deepEqual(actual.legs.map(({id,toId,departAt,arriveAt,durationMinutes})=>({id,toId,departAt,arriveAt,durationMinutes})),
  value.days[0].legs.map(({id,toId,departAt,arriveAt,durationMinutes})=>({id,toId,departAt,arriveAt,durationMinutes})));
 assert.deepEqual(value,original);
});
test('CAL-04 retains the duration-only taxi as a planning draft without inventing times',()=>{
 const value=claims({alias:false}),journey=accepted(value);
 const day=journey.referencePlan.days.at(-1);
 assert.equal(day.legs.length,1);
 assert.equal(day.legs[0].fromId,day.id+':start');
 assert.equal(day.legs[0].toId,day.id+':end');
 assert.equal(day.legs[0].durationMinutes,35);
 assert.equal(day.legs[0].departAt,null);
 assert.equal(day.legs[0].arriveAt,null);
 assert.equal(day.legs[0].mode,'taxi');
});

test('unselected, ambiguous, out-of-order or overlapping hotel anchors remain review-only',()=>{
 const variants=[
  c=>{c.journey.lodging[0].chosenOptionId=null},
  c=>{c.journey.lodging[0].chosenOptionId=c.journey.lodging[0].options[1].id},
  c=>{c.journey.lodging[0].options.push(structuredClone(c.journey.lodging[0].options[0]))},
  c=>{c.days[1].preliminaryOptions.push({...c.days[1].preliminaryOptions[0],id:c.journey.lodging[0].chosenOptionId})},
  c=>{c.journey.dayBindings[0].lodgingGroupId=null},
  c=>{c.days[0].legs.reverse()},
  c=>{c.days[0].legs[1].departAt='2027-01-22T13:20:00+01:00';c.days[0].legs[1].arriveAt='2027-01-22T13:40:00+01:00'},
  c=>{c.days[0].legs.push({...c.days[0].legs[1],id:'competing-hotel-leg'})}
 ];
 for(const mutate of variants){
  const value=claims();
  // A genuine independent option shape for the collision case.
  if(!value.days[1].preliminaryOptions.length)value.days[1].preliminaryOptions.push({
   id:'other-option',title:'خيار اصطناعي',place:structuredClone(value.days[1].visits[0].place),
   intendedDate:value.days[1].date,proposedStart:null,dateEvidence:{basis:'unknown',citations:[]},reason:'بديل'});
  mutate(value);
  const result=project(value);
  assert.equal(result.status,'review_needed');
  assert.equal(result.candidate.referencePlan.days[0].legs.find(l=>l.id==='d1-l1').fromId,'start');
 }
});
test('known duration does not excuse an impossible window, missing mode, duration or protected conflict',()=>{
 for(const mutate of [
  c=>{c.days.at(-1).legs[0].durationMinutes=181},
  c=>{c.days.at(-1).legs[0].mode=null},
  c=>{c.days.at(-1).legs[0].durationMinutes=null},
  c=>{const leg=c.days.at(-1).legs[0];leg.departAt='2027-01-25T11:50:00+01:00'},
  c=>{const back=c.journey.travelSegments.at(-1);back.departAt='2027-01-25T09:20:00+01:00';back.arriveAt='2027-01-25T17:20:00+03:00'},
  c=>{c.days[1].visits.find(v=>v.kind==='protected').start+=30}
 ]){
  const value=claims();mutate(value);
  const result=project(value);
  assert.equal(result.status,'review_needed');
  assert.ok(result.issues.length||result.pending.length);
 }
});
test('selected airport–hotel–visit chain preserves independently unresolved timestamps in CAL-04 and CAL-08',()=>{
 for(const id of [runId,calibrationRunIds[4]]){
  const {input}=calibrationCase(id),{ownedAppointments}=referenceWholeInput(input);
  for(const alias of ['start','d1:start']){
   for(const fields of [[['departAt'],['departAt']],[['arriveAt'],['arriveAt']],[['departAt','arriveAt'],['departAt','arriveAt']],[[],['departAt','arriveAt']],[['departAt','arriveAt'],[]],[['departAt'],['arriveAt']],[['arriveAt'],['departAt']]]){
    const value=calibrationTestClaims(id),day=value.days[0];
    if(id!==runId){
     const first=day.legs[0],hotel=value.journey.lodging[0].chosenOptionId;
     day.start-=30;
     day.legs.splice(1,0,{...first,id:'hotel-to-visit',fromId:hotel});
     first.toId=hotel;
     first.departAt=new Date(Date.parse(first.departAt)-1800000).toISOString().replace('.000Z','Z');
     first.arriveAt=new Date(Date.parse(first.arriveAt)-1800000).toISOString().replace('.000Z','Z');
    }
    day.legs[0].fromId=alias;
    for(const [index,keys] of fields.entries())for(const field of keys)day.legs[index][field]=null;
    const result=projectWholeReferenceJourney({response:response(value),input,ownedAppointments});
    assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues??[]));
    assert.deepEqual(result.journey.referencePlan.days[0].legs.slice(0,2).map(l=>[l.departAt,l.arriveAt,l.durationMinutes]),
     day.legs.slice(0,2).map(l=>[l.departAt,l.arriveAt,l.durationMinutes]));
   }
  }
 }
});
test('partially timed airport–hotel chain rejects a combined duration or known order that cannot fit',()=>{
 const variants=[
  (day,a,b)=>{a.durationMinutes=day.visits[0].start-day.start;b.durationMinutes=1},
  (day,a,b)=>{a.arriveAt='2027-01-22T13:50:00+01:00';b.departAt='2027-01-22T13:40:00+01:00'},
  (day,a)=>{a.departAt='2027-01-22T12:00:00+01:00'},
  (day,a)=>{a.durationMinutes=null}
 ];
 for(const [index,mutate] of variants.entries()){
  const value=claims(),day=value.days[0],[a,b]=day.legs;
  for(const leg of [a,b]){leg.departAt=null;leg.arriveAt=null}
  mutate(day,a,b);
  const result=project(value);
  assert.equal(result.status,'review_needed');
  if(index===3)assert.ok(result.pending.some(i=>i.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'));
  else assert.ok(result.issues.some(i=>i.code==='LEG_WINDOW_CONFLICT'),JSON.stringify(result.issues));
 }
});
test('whole v2 shape preserves nullable times; strict v1 rejects the same missing timestamps',()=>{
 const {referencePlan}=accepted(claims());
 assert.deepEqual(restoreWholeConditionalReferencePlan(referencePlan),referencePlan);
 const legacy={...referencePlan,version:1,days:referencePlan.days.map(day=>({...day,
  legs:day.legs.map(({cost,costEvidence,alternatives,...leg})=>leg)}))};
 assert.throws(()=>restoreConditionalReferencePlan(legacy),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
 const invalid=structuredClone(referencePlan);delete invalid.days.at(-1).legs[0].departAt;
 assert.throws(()=>restoreWholeConditionalReferencePlan(invalid),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
});
function client(base,owner){
 return async(path,body,status=200)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
const jobPath='/itineraries/jobs/'+input.requestId,draftPath='/itineraries/'+input.requestId;
async function waitDraft(call){
 for(let n=0;n<100;n++){
  const job=await call(jobPath);
  if(job.status!=='running'){assert.equal(job.status,'draft_ready');return job}
  await sleep(20);
 }
 assert.fail('draft not ready');
}
function unmodified(before,after){
 assert.deepEqual(after.referencePlan.days.filter((_,i)=>i!==1),before.referencePlan.days.filter((_,i)=>i!==1));
 assert.deepEqual(after.travelSegments,before.travelSegments);
 assert.deepEqual(after.lodging,before.lodging);
 const fixed=j=>j.referencePlan.days.flatMap(d=>d.visits.filter(v=>v.kind==='protected'));
 assert.deepEqual(fixed(after),fixed(before));
 assert.equal(fixed(after)[0].start,900);
 assert.equal(fixed(after)[0].durationMinutes,60);
}
async function saveEdit(call){
 const {journey,trip,canApprove}=await call(draftPath);
 assert.equal(canApprove,true);
 await call(draftPath+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const path='/trips/'+trip.id,record=await call(path+'/model');
 assert.deepEqual(record.journey,journey);
 const visit=record.journey.referencePlan.days[1].visits.find(v=>v.kind==='place');
 const command={baseRevision:2,activityId:visit.id,proposedStart:720};
 const {previewFingerprint}=await call(path+'/reference-visit-edit/preview',command);
 await call(path+'/reference-visit-edit/approve',{...command,previewFingerprint});
 const after=await call(path+'/model');
 assert.equal(after.revision,3);
 assert.equal(after.journey.referencePlan.days[1].visits.find(v=>v.id===visit.id).start,720);
 unmodified(journey,after.journey);
 await call(path+'/reference-visit-edit/preview',{baseRevision:3,activityId:visit.id,proposedStart:895},422);
 return {path,after};
}
test('CAL-04 durable injected journey saves and reads back after restart, edits only flexible visit',async t=>{
 const host=createCalibrationCaseTest(runId,{transformClaims:()=>claims()});
 t.after(()=>host.close());
 let call=client(await host.listen(),host.accounts[0]);
 await call('/itineraries/jobs',input,202);
 await waitDraft(call);
 let next=await host.restart();call=client(next.base,next.owner);
 await waitDraft(call);
 const {path,after}=await saveEdit(call);
 next=await host.restart();call=client(next.base,next.owner);
 assert.deepEqual(await call(path+'/model'),after);
 assert.equal((await call(jobPath)).status,'saved');
 assert.equal(host.generationCalls(),1);
});
const hash=text=>createHash('sha256').update(text).digest('hex');
// Synthetic historical pair, not a live report or proof that a provider ran.
// Record the pre-fix projection under the exact old reader, never rewrite it.
function privatePair(t,value=claims()){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-cal04-repair-test-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const env={RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('unexpected provider')};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId,requestId:input.requestId,caseId:plan.caseId,identity:plan.identity,model:plan.model,
  settings:plan.settings,requestFingerprint,transport:'configured_provider',approvalRef:'CAL04_Sentinel_'+'a'.repeat(32),
  status:'started',providerExecution:'unknown'};
 const report={...claim,status:'reported',providerExecution:'response_returned',
  ...wholeReferencePilotReport(response(value),{env,legacyDaily:true})};
 assert.equal(report.result,'review_needed');
 const claimText=JSON.stringify(claim),reportText=JSON.stringify(report);
 const claimPath=join(directory,runId+'.claim.json'),reportPath=join(directory,runId+'.json');
 writeFileSync(claimPath,claimText,{mode:0o600});writeFileSync(reportPath,reportText,{mode:0o600});
 return {env,claimText,reportText,claimPath,reportPath,options:{directory,claimSha256:hash(claimText),reportSha256:hash(reportText)}};
}
test('pinned historical CAL-04 copy opens a non-dispatchable local repair host and preserves original bytes',async t=>{
 const pair=privatePair(t),{options,claimText,reportText,env}=pair;
 assert.equal(replayWholeReferencePilot(claimText,reportText,{env}).result,'review_needed');
 assert.throws(()=>createCal04RepairServer({...options,reportSha256:'0'.repeat(64)}),{code:'CAL04_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal04RepairServer(options);t.after(()=>host.close());
 const base=await host.listen(),call=client(base,host.accounts[0]);
 const h=await call('/health');
 assert.equal(h.calibrationRepair,true);assert.equal(h.openaiConfigured,false);
 assert.equal(h.database,'temporary_sqlite');assert.equal(h.liveCalibrationRun,runId);
 assert.equal((await fetch(base+jobPath)).status,401);
 await call('/itineraries/jobs',input,403);
 assert.equal((await call('/itineraries/request-id')).requestId,input.requestId);
 await waitDraft(call);
 await saveEdit(call);
 await call('/itineraries/jobs',input,403);
 assert.equal(host.generationCalls(),0);
 assert.equal(host.pilotEvidence().recordedResult,'review_needed');
 assert.equal(host.pilotEvidence().result,'conditional_draft');
 assert.equal(readFileSync(pair.claimPath,'utf8'),claimText);
 assert.equal(readFileSync(pair.reportPath,'utf8'),reportText);
 const forged={...JSON.parse(reportText),projected:{...JSON.parse(reportText).projected,issues:[]}};
 const modified=JSON.stringify(forged);
 writeFileSync(pair.reportPath,modified);
 assert.throws(()=>createCal04RepairServer({...options,reportSha256:hash(modified)}),{code:'CAL04_PRIVATE_REPAIR_REQUIRED'});
});
test('pinned copy with a real protected conflict remains unavailable and cannot save or dispatch',async t=>{
 const value=claims();value.days[1].visits.find(v=>v.kind==='protected').start+=30;
 const pair=privatePair(t,value),host=createCal04RepairServer(pair.options);
 t.after(()=>host.close());
 const call=client(await host.listen(),host.accounts[0]);
 assert.equal((await call(jobPath)).status,'unavailable');
 await call(draftPath,undefined,404);
 await call(draftPath+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},404);
 await call('/itineraries/jobs',input,403);
 assert.equal((await call('/me/trips')).trips.length,0);
 assert.equal(host.generationCalls(),0);
});
