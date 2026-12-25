import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {referenceGeneralTaskDefinition} from '../server/reference-general-task-definition.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {generalDuplicateKey} from '../server/reference-general-flexible-identity.mjs';
import {openGeneralOperatorLedger} from '../server/reference-general-operator-ledger.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const model='synthetic-only',owner='owner',at=Date.parse('2026-12-25T23:59:00Z');
const known={destination:'مدينة اختبار',startDate:'2027-06-01',endDate:'2027-06-03'};
const flexible={destination:'مدينة اختبار'};
function snapshot(session,input,createdAt=at){
 return buildGeneralCalibrationPreview({...input,requestId:session.requestId},{model,runId:session.runId,createdAt});
}
function priorSnapshot(current,flexibleDates){
 const def=referenceGeneralTaskDefinition({flexibleDates,legacyTravelOptions:true});
 const requestBody={...current.requestBody,instructions:def.instructions};
 return {...current,requestBody,requestFingerprint:jsonHash(requestBody),taskIdentity:{...current.taskIdentity,fingerprint:def.fingerprint}};
}
function binding(s){return {requestId:s.requestId,runId:s.runId,inputFingerprint:s.inputFingerprint,
 requestFingerprint:s.requestFingerprint,snapshotFingerprint:jsonHash(s)}}

test('travel choices extension changes exact authorization bytes but recovery key ignores only known prompt versions and flexible reference date',()=>{
 for(const [input,flexibleDates] of [[known,false],[flexible,true]]){
  const session={requestId:randomUUID(),runId:randomUUID()},s=snapshot(session,input),old=priorSnapshot(s,flexibleDates);
  assert.notEqual(s.requestFingerprint,old.requestFingerprint);
  assert.equal(generalDuplicateKey(s.requestBody),generalDuplicateKey(old.requestBody));
  assert.notEqual(generalDuplicateKey(s.requestBody),generalDuplicateKey(snapshot(session,{...input,destination:'أخرى'}).requestBody));
  assert.notEqual(generalDuplicateKey(s.requestBody),generalDuplicateKey({...s.requestBody,model:'different'}));
  assert.notEqual(generalDuplicateKey(s.requestBody),generalDuplicateKey({...s.requestBody,max_tool_calls:s.requestBody.max_tool_calls+1}));
  assert.equal(generalDuplicateKey({...s.requestBody,instructions:s.requestBody.instructions+'unknown revision'}),null);
 }
 const session={requestId:randomUUID(),runId:randomUUID()};
 assert.equal(generalDuplicateKey(snapshot(session,flexible,at).requestBody),
  generalDuplicateKey(snapshot(session,flexible,at+120000).requestBody));
});
for(const [input,flexibleDates] of [[known,false],[flexible,true]])test('operator recovers pre-travel-options receipt instead of dispatching again: '+(flexibleDates?'flexible':'dated'),t=>{
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-options-identity-')));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
 let clock=at;
 const grant={grantId:randomUUID(),ownerId:owner,model,approvedAt:at-10000,expiresAt:at+86400000,requestFingerprints:null,
  perRequestMicros:10000000,totalMicros:10000000,maxRequests:1,inputTokenAllowance:500000,timeoutMs:900000};
 const opts={testOnly:true,liveEnabled:false,grant,rates,clock:()=>clock};
 let ledger=openGeneralOperatorLedger(dir,opts);
 try{
  let api=ledger.forOwner(owner),first=api.createSession(),old=priorSnapshot(snapshot(first,input),flexibleDates);
  api.lockSnapshot(old);
  const claimed=api.claim(first.requestId,binding(old));
  assert.equal(claimed.claimed,true);
  // The reply was lost. No receipt can be issued again, even with the
  // new prompt or (for the flexible task) a new UTC date.
  assert.equal(claimed.state.status,'unknown_outcome');
  ledger.close();clock+=120000;ledger=openGeneralOperatorLedger(dir,{...opts,reopen:true});api=ledger.forOwner(owner);
  const next=api.createSession(),fresh=snapshot(next,input,clock);api.lockSnapshot(fresh);
  assert.notEqual(old.requestFingerprint,fresh.requestFingerprint);
  const recovered=api.claim(next.requestId,binding(fresh));
  assert.equal(recovered.claimed,false);assert.equal(recovered.state.requestId,first.requestId);
  assert.equal(recovered.state.receipt.receiptId,claimed.state.receipt.receiptId);
  assert.equal(api.recover(next.requestId).status,'unknown_outcome');
  assert.throws(()=>ledger.forOwner('other').recover(first.requestId));
 }finally{ledger.close()}
});
