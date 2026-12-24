// #603: isolated free operator/traveler rehearsal. This is a server-side
// adapter, not HTTP or authentication. Only a trusted authenticated host may
// bind forOwner. Never accept owner, model, receipt body, raw snapshot, or
// synthetic output from a traveler request. No provider or injected transport.
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {openGeneralCalibrationRehearsalLedger} from './reference-general-rehearsal-ledger.mjs';
import {fail,jsonHash,matchesBinding} from './reference-general-rehearsal-record.mjs';

const conflict=()=>fail('REHEARSAL_PREVIEW_STALE');
const locked=()=>fail('GENERAL_CALIBRATION_INPUT_LOCKED');
function previewBinding(snapshot){
 if(snapshot===null)return null;
 const {requestId,runId,inputFingerprint,requestFingerprint}=snapshot;
 return {requestId,runId,inputFingerprint,requestFingerprint,snapshotFingerprint:jsonHash(snapshot)};
}
// Deliberate allowlist, not a spread of internal ledger state. In particular
// the request body, owner data, approval internals and claim token stay server-side.
function publicView(state,snapshot=state.snapshot){
 const {requestId,runId,receipt,result,timing}=state;
 const binding=previewBinding(snapshot);
 return {mode:'rehearsal',requestId,runId,status:state.status,locked:state.snapshot!==null,
  binding,inputFingerprint:binding?.inputFingerprint??null,requestFingerprint:binding?.requestFingerprint??null,
  contractGaps:snapshot?.contractGaps??[],
  taskIdentity:snapshot?.taskIdentity??null,
  receipt:receipt===null?null:{receiptId:receipt.receiptId,scope:receipt.scope,issuedAt:receipt.issuedAt},
  result,timing,networkExecuted:false,dispatchApproved:false};
}
function requireBinding(expected,snapshot){
 if(snapshot===null||!matchesBinding(expected,previewBinding(snapshot)))throw conflict();
}
function syntheticFixture(value){
 // A preconfigured raw JSON fixture, not a callback, provider response or
 // a traveler-supplied replacement. Never place it in the model request.
 if(value===null||typeof value!=='object'||Array.isArray(value))throw fail('REHEARSAL_SYNTHETIC_FIXTURE_REQUIRED');
 const fixture=JSON.parse(JSON.stringify(structuredClone(value)));
 if(fixture===null||typeof fixture!=='object'||Array.isArray(fixture))throw fail('REHEARSAL_SYNTHETIC_FIXTURE_REQUIRED');
 return fixture;
}
function ownerAccess(records,model,fixture){
 function current(input){
  const state=records.recover(input?.requestId);
  if(state.snapshot!==null){
   if(state.snapshot.inputFingerprint!==jsonHash(input))throw locked();
   return {state,snapshot:state.snapshot};
  }
  return {state,snapshot:buildGeneralCalibrationPreview(input,{model,runId:state.runId})};
 }
 function preview(input){
  const {state,snapshot}=current(input);
  if(state.snapshot!==null)return publicView(state);
  return publicView({...state,status:snapshot.status},snapshot);
 }
 function finalize(input,expected){
  const {snapshot}=current(input);
  requireBinding(expected,snapshot);
  return publicView(records.lockSnapshot(snapshot));
 }
 function rehearse(requestId,expected){
  const state=records.recover(requestId);
  requireBinding(expected,state.snapshot);
  // Receipt only for the locked request. The ledger rejects needs_contract,
  // rejects a stale binding and atomically admits only one claimant.
  const {receipt}=records.receipt(requestId,expected);
  const claim=records.claim(requestId,receipt.receiptId);
  if(!claim.claimed)return publicView(claim);
  return publicView(records.complete(requestId,receipt.receiptId,claim.claimToken,fixture));
 }
 return Object.freeze({createSession:()=>publicView(records.createSession()),preview,finalize,rehearse,
  recover:requestId=>publicView(records.recover(requestId))});
}
export function openGeneralCalibrationRehearsalAccess(directory,{testOnly=false,reopen=false,clock=Date.now,model,syntheticResponse}={}){
 if(testOnly!==true)throw fail('REHEARSAL_LEDGER_TEST_ONLY');
 if(typeof model!=='string'||!model.trim())throw fail('GENERAL_CALIBRATION_MODEL_REQUIRED');
 const fixture=syntheticFixture(syntheticResponse);
 const ledger=openGeneralCalibrationRehearsalLedger(directory,{testOnly,reopen,clock});
 return Object.freeze({forOwner:owner=>ownerAccess(ledger.forOwner(owner),model,fixture),close:()=>ledger.close()});
}
