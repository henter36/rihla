import {mkdtempSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditCal03} from '../scripts/research-cal03-audit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyExcursion} from './helpers/traveler-calibration.mjs';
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
function isolatedFiles(t){
 const home=mkdtempSync(join(tmpdir(),'cal03-check-'));
 t.after(()=>rmSync(home,{recursive:true,force:true}));
 const dir=join(home,'.rihla-cal03-20270122');
 mkdirSync(dir,{mode:0o700});
 const claimPath=join(dir,CALIBRATION_RUN+'.claim.json'),reportPath=join(dir,CALIBRATION_RUN+'.json');
 function write({claim,report}){
  writeFileSync(claimPath,JSON.stringify(claim));
  writeFileSync(reportPath,JSON.stringify(report));
 }
 const snapshot=()=>readdirSync(dir).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name),'utf8')]);
 const run=()=>spawnSync(process.execPath,['--no-warnings',script],{encoding:'utf8',env:{HOME:home}});
 return {dir,write,snapshot,run};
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
