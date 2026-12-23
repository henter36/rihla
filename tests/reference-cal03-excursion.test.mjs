import {copyProof,openLocalWeb} from '../mobile/scripts/launch-traveler-calibration.mjs';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {journeyRows} from '../mobile/ui/whole-journey.cjs';
import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditCal03} from '../scripts/research-cal03-audit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExcursion,createPrivateCalibrationTest} from './helpers/traveler-calibration.mjs';
import {syntheticPlan} from '../server/reference-whole-device-fixture.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {CALIBRATION_RUN,REHEARSAL} from '../server/reference-whole-pilot-selection.mjs';
import {wholeReferencePilotCase,wholeReferencePilotReport} from '../server/reference-whole-pilot-report.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {auditWholeReferencePilot,replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';

const env={RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_CAL03_WEB:CALIBRATION_RUN,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
 OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>assert.fail('unexpected dispatch')};
function claims(){
 const {input}=wholeReferencePilotCase(env),[appointment]=referenceWholeInput(input).ownedAppointments;
 const value=syntheticPlan(appointment),{days}=value;
 days[1].visits[1].place.name=appointment.place;
 applyExcursion(value);
 return JSON.stringify(value).replaceAll('2026-12-','2027-01-');
}

function historicalPair(text=claims()){
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId:CALIBRATION_RUN,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,
  requestFingerprint,transport:'injected_test',status:'started',providerExecution:'unknown'};
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]};
 const prior=wholeReferencePilotReport({identity:plan.identity,raw},{env,linearReview:true});
 return {claim,report:{...claim,status:'reported',...prior,providerExecution:'response_returned'}};
}

test('CAL-03 historical replay remains read-only while the current audit distinguishes the two unknown trains',()=>{
 const {claim,report}=historicalPair();
 assert.equal(report.result,'review_needed');
 assert.equal(report.projected.issues.length,6);
 assert.equal(report.projected.pending.length,3);
 const args=[JSON.stringify(claim),JSON.stringify(report),{env}];
 const audit=auditWholeReferencePilot(...args);
 assert.equal(audit.currentResult,'conditional_draft');
 assert.equal(audit.eligibleForSave,false);
 assert.deepEqual(audit.pending.map(p=>p.code),['WHOLE_TRANSPORT_TIMING_UNKNOWN','WHOLE_TRANSPORT_TIMING_UNKNOWN']);
 assert.equal(replayWholeReferencePilot(...args).result,'review_needed');
 report.projected.issues.pop();
 assert.throws(()=>replayWholeReferencePilot(args[0],JSON.stringify(report),{env}),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});

const script=fileURLToPath(new URL('../scripts/research-cal03-audit.mjs',import.meta.url));
function isolatedFiles(t,name='.rihla-cal03-20270122'){
 const home=mkdtempSync(join(tmpdir(),'cal03-check-'));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const dir=join(home,name);
 mkdirSync(dir,{mode:0o700});
 const claimPath=join(dir,CALIBRATION_RUN+'.claim.json'),reportPath=join(dir,CALIBRATION_RUN+'.json');
 function write({claim,report}){
  writeFileSync(claimPath,JSON.stringify(claim));
  writeFileSync(reportPath,JSON.stringify(report));
 }
 const snapshot=()=>readdirSync(dir).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name),'utf8')]);
 const run=()=>spawnSync(process.execPath,['--no-warnings',script],{encoding:'utf8',env:{HOME:home}});
 return {home,dir,write,snapshot,run};
}
// Synthetic records with the shape of the owner files, created in a private
// temporary home only. No provider, real authorization or approval file.
function ownerShape(text){
 const pair=historicalPair(text);
 for(const record of [pair.claim,pair.report]){
  record.transport='configured_provider';
  record.approvalRef='private-fixture-only';
 }
 return pair;
}
test('CAL-03 operator check prints only codes and leaves both input files unchanged',t=>{
 const files=isolatedFiles(t);
 files.write(ownerShape());
 const before=files.snapshot(),result=files.run();
 assert.equal(result.status,0);
 assert.equal(result.stderr,'');
 assert.deepEqual(JSON.parse(result.stdout),{
  historical:'REVIEW_ONLY',hotel:'HOTEL_ID_MATCH',current:'CONDITIONAL_DRAFT',
  issues:[],pending:['WHOLE_TRANSPORT_TIMING_UNKNOWN','WHOLE_TRANSPORT_TIMING_UNKNOWN'],
  mode:'AUDIT_ONLY_NO_SAVE',files:'UNCHANGED'
 });
 assert.deepEqual(files.snapshot(),before);
});
test('CAL-03 operator check identifies a different intermediary without exposing its ID',t=>{
 const files=isolatedFiles(t),value=JSON.parse(claims());
 const [first,next]=value.days[0].legs;
 first.toId='private-intermediary';next.fromId=first.toId;
 files.write(ownerShape(JSON.stringify(value)));
 const result=auditCal03(files.dir);
 assert.equal(result.hotel,'HOTEL_ID_MISMATCH');
 assert.equal(result.current,'REVIEW_NEEDED');
 assert.ok(result.issues.includes('LEG_ADJACENCY_REVIEW'));
 assert.ok(result.pending.includes('LEG_MISSING'));
 assert.doesNotMatch(JSON.stringify(result),/private/);
});
test('CAL-03 rejects missing, rehearsal, mismatched or changed records without printing internals',t=>{
 const files=isolatedFiles(t);
 const missing=files.run();
 assert.equal(missing.status,1);
 assert.equal(missing.stderr.trim(),'CAL03_AUDIT_REJECTED');
 files.write(historicalPair());
 assert.throws(()=>auditCal03(files.dir));
 const pair=ownerShape();
 pair.report.approvalRef='another-private-fixture';
 files.write(pair);
 assert.throws(()=>auditCal03(files.dir));
 pair.report.approvalRef=pair.claim.approvalRef;
 pair.report.projected.issues.pop();
 files.write(pair);
 const invalid=files.run();
 assert.equal(invalid.status,1);
 assert.equal(invalid.stdout,'');
 assert.equal(invalid.stderr.trim(),'CAL03_AUDIT_REJECTED');
});

function stagedCopy(t,plan=JSON.parse(claims())){
 const files=isolatedFiles(t,'.rihla-cal03-web-copy');
 const old={HOME:process.env.HOME,RIHLA_CAL03_COPY_SHA256:process.env.RIHLA_CAL03_COPY_SHA256};
 t.after(()=>{
  for(const [key,value] of Object.entries(old)){
   if(value===undefined)delete process.env[key];
   else process.env[key]=value;
  }
 });
 process.env.HOME=files.home;
 plan.days[1].visits[0].title='زيارة من النسخة الخاصة';
 const pair=ownerShape(JSON.stringify(plan));
 files.write(pair);
 process.env.RIHLA_CAL03_COPY_SHA256=createHash('sha256').update(JSON.stringify(pair.report)).digest('hex');
 return {files,pair};
}
test('private copy refuses a different digest or mismatched claim without falling back',t=>{
 const {files,pair}=stagedCopy(t);
 pair.claim.approvalRef='other';
 files.write(pair);
 assert.throws(()=>createPrivateCalibrationTest(),{message:'CAL03_COPY_REJECTED'});
 pair.claim.approvalRef=pair.report.approvalRef;
 files.write(pair);
 process.env.RIHLA_CAL03_COPY_SHA256='0'.repeat(64);
 assert.throws(()=>createPrivateCalibrationTest(),{message:'CAL03_COPY_REJECTED'});
});
function checkCopy(journey){
 const days=journey.referencePlan.days;
 assert.equal(days.length,4);
 assert.equal(days.flatMap(d=>d.visits).length,5);
 const rows=journeyRows(journey,days[2].id).filter(row=>row.title.includes('قطار'));
 assert.equal(rows.length,2);
 for(const row of rows){
  assert.match(row.lines[0],/وقت المغادرة غير محدد/);
  assert.match(row.lines[0],/وقت الوصول غير محدد/);
 }
 const [visit,fixed]=days[1].visits;
 assert.equal(visit.title,'زيارة من النسخة الخاصة');
 assert.equal(fixed.start,900);
 assert.equal(fixed.durationMinutes,60);
 assert.equal(fixed.place.name,'متحف برادو');
 return {visit,fixed};
}
test('private CAL-03 copy uses one injected response, recovers by GET and edits only the temporary trip',async t=>{
 const {files}=stagedCopy(t),before=files.snapshot();
 const host=createPrivateCalibrationTest();
 t.after(()=>host.close());
 const proof=copyProof(host,true);
 writeFileSync(join(files.home,'index.html'),'<html></html>');
 const web=await openLocalWeb(host,files.home,proof.intercept,true);
 t.after(()=>{web.server.close();web.server.closeAllConnections()});
 let base=web.base,[owner]=host.accounts;
 const call=async(path,body,expected=200)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{
   Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal(r.status,expected);
  return r.json();
 };
 assert.equal((await call('/health')).openaiConfigured,false);
 const input=structuredClone(host.input);
 delete input.originCountry;
 const jobs='/itineraries/jobs',status=jobs+'/'+input.requestId,draft='/itineraries/'+input.requestId;
 assert.equal((await fetch(base+status)).status,401);
 await assert.rejects(call(jobs,input,202),{name:'TypeError'});
 assert.equal((await fetch(base+status)).status,401);
 assert.equal(proof.summary().readsAfterSubmit,0);
 let job=await call(status);
 for(let i=0;i<100&&job.status==='running';i++){await sleep(15);job=await call(status)}
 assert.equal(job.status,'draft_ready');
 assert.equal(host.pilotEvidence().recordedTransport,'injected_test');
 const counts=proof.summary();
 assert.equal(counts.dropped,1);
 assert.equal(counts.submitted,1);
 assert.ok(counts.readsAfterSubmit>0);
 const {visit,fixed}=checkCopy((await call(draft)).journey);
 await call(draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 const next=await host.restart({listen:false});
 const reopened=await openLocalWeb(next,files.home,proof.intercept,true);
 t.after(()=>{reopened.server.close();reopened.server.closeAllConnections()});
 base=reopened.base;
 [owner]=next.accounts;
 assert.deepEqual(proof.summary().httpSteps,['draft','saved']);
 const [saved]=(await call('/me/trips')).trips;
 assert.equal(saved.id,job.draftTripId);
 const trip='/trips/'+saved.id,edit=trip+'/reference-visit-edit/';
 const read=async()=>checkCopy((await call(trip+'/model')).journey);
 assert.deepEqual(await read(),{visit,fixed});
 const change={baseRevision:2,activityId:visit.id,proposedStart:720};
 const {previewFingerprint}=await call(edit+'preview',change);
 await call(edit+'approve',{...change,previewFingerprint});
 assert.equal(proof.summary().httpSteps.at(-1),'edited');
 const after=await read();
 assert.deepEqual(proof.summary().httpSteps,['draft','saved','listed','opened','previewed','edited','readBack']);
 assert.ok(!JSON.stringify(proof.summary()).includes(saved.id));
 assert.equal(after.visit.start,720);
 assert.deepEqual(after.fixed,fixed);
 assert.equal(host.generationCalls(),1);
 assert.deepEqual(files.snapshot(),before);
});

test('copy counters include unanswered submissions and exclude failed or unrelated reads',()=>{
 const proof=copyProof({input:{requestId:'case'},generationCalls:()=>0},false);
 const submit={method:'POST'},jobs={pathname:'/itineraries/jobs'};
 proof.intercept.onRequest(submit,jobs);
 assert.equal(proof.summary().submitted,1);
 function finish(method,pathname,statusCode){
  const res={once(event,callback){assert.equal(event,'finish');callback()}};
  proof.intercept({method},res,{pathname},{statusCode});
 }
 finish('GET','/itineraries/jobs/other',200);
 finish('GET','/itineraries/jobs/case',404);
 finish('GET','/itineraries/case',200);
 finish('POST','/itineraries/case/approve',201);
 finish('GET','/me/trips',200);
 finish('GET','/trips/abc/model',200);
 finish('POST','/trips/def/reference-visit-edit/preview',200);
 finish('POST','/trips/abc/reference-visit-edit/preview',422);
 assert.deepEqual(proof.summary(),{submitted:1,dropped:0,readsAfterSubmit:0,injectedCalls:0,
  httpSteps:['draft','saved','listed','opened']});
});

function recoveryExercise(t,plan){
 const {files}=stagedCopy(t,plan),before=files.snapshot();
 const recovery=fileURLToPath(new URL('../scripts/research-cal03-recovery.mjs',import.meta.url));
 return digest=>{
  const result=spawnSync(process.execPath,['--no-warnings',recovery],{encoding:'utf8',
   env:{HOME:files.home,TMPDIR:files.home,RIHLA_CAL03_COPY_SHA256:digest}});
  assert.deepEqual(files.snapshot(),before);
  assert.deepEqual(readdirSync(files.home),['.rihla-cal03-web-copy']);
  return result;
 };
}
test('CAL-03 recovers three lost replies across restarts and checks the full edited model after expiry',t=>{
 const run=recoveryExercise(t);
 const invalid=run('0'.repeat(64));
 assert.equal(invalid.status,1);
 assert.equal(invalid.stdout,'');
 assert.equal(invalid.stderr.trim(),'CAL03_RECOVERY_REJECTED');
 const valid=run(process.env.RIHLA_CAL03_COPY_SHA256);
 assert.equal(valid.status,0,valid.stderr);
 assert.equal(valid.stderr,'');
 assert.deepEqual(JSON.parse(valid.stdout),{mode:'ISOLATED_HTTP',injectedCalls:1,lostReplies:3,
  restarts:3,trips:1,revision:3,protected:'UNCHANGED',unknownTrains:2,finalReadOnly:true});
});
test('CAL-03 recovery reports no nearby slot without forcing a scheduled transfer or exposing the plan',t=>{
 const plan=JSON.parse(claims());
 plan.days[1].legs[1].mode='transit';
 const run=recoveryExercise(t,plan);
 const blocked=run(process.env.RIHLA_CAL03_COPY_SHA256);
 assert.equal(blocked.status,1);
 assert.equal(blocked.stdout,'');
 assert.equal(blocked.stderr.trim(),'CAL03_NO_NEARBY_EDIT');
});
