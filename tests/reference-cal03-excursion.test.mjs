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

test('CAL-03 historical replay remains read-only while the current audit distinguishes the two unknown trains',()=>{
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 const claim={runId:CALIBRATION_RUN,caseId:plan.caseId,identity:plan.identity,model:plan.model,settings:plan.settings,
  requestFingerprint,transport:'injected_test',status:'started',providerExecution:'unknown'};
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:claims()}]}]};
 const prior=wholeReferencePilotReport({identity:plan.identity,raw},{env,linearReview:true});
 assert.equal(prior.result,'review_needed');
 assert.equal(prior.projected.issues.length,6);
 assert.equal(prior.projected.pending.length,3);
 const report={...claim,status:'reported',...prior,providerExecution:'response_returned'};
 const args=[JSON.stringify(claim),JSON.stringify(report),{env}];
 const audit=auditWholeReferencePilot(...args);
 assert.equal(audit.currentResult,'conditional_draft');
 assert.equal(audit.eligibleForSave,false);
 assert.deepEqual(audit.pending.map(p=>p.code),['WHOLE_TRANSPORT_TIMING_UNKNOWN','WHOLE_TRANSPORT_TIMING_UNKNOWN']);
 assert.equal(replayWholeReferencePilot(...args).result,'review_needed');
 report.projected.issues.pop();
 assert.throws(()=>replayWholeReferencePilot(args[0],JSON.stringify(report),{env}),{code:'REFERENCE_WHOLE_REPLAY_PROJECTION_MISMATCH'});
});
