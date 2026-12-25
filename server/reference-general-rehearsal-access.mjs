// #603: isolated free operator/traveler rehearsal. This is a server-side
// adapter, not HTTP or authentication. Only a trusted authenticated host may
// bind forOwner. Never accept owner, model, receipt body, raw snapshot, or
// synthetic output from a traveler request. No provider or injected transport.
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {openGeneralCalibrationRehearsalLedger} from './reference-general-rehearsal-ledger.mjs';
import {reviewGeneralJourneyResponse} from './reference-general-journey-review.mjs';
import {inputFingerprint as hashInput} from './reference-general-input-canonical.mjs';
import {fail,jsonHash,matchesBinding} from './reference-general-rehearsal-record.mjs';

const conflict=()=>fail('REHEARSAL_PREVIEW_STALE');
const locked=()=>fail('GENERAL_CALIBRATION_INPUT_LOCKED');
function previewBinding(snapshot){
 if(snapshot===null)return null;
 const {requestId,runId,inputFingerprint,requestFingerprint}=snapshot;
 return {requestId,runId,inputFingerprint,requestFingerprint,snapshotFingerprint:jsonHash(snapshot)};
}
function resultReview(snapshot,result){
 if(result===null)return null;
 if(snapshot?.taskIdentity.version!==4||!Array.isArray(result.response?.output)){
  return {status:'transport_only',canSave:false,canApprove:false,canSaveDraft:false};
 }
 try{
  const {claims,...review}=reviewGeneralJourneyResponse(snapshot,result.response);
  // Raw synthetic response is already in result; don't duplicate it or
  // expose the server input through diagnostics.
  return review;
 }catch{
  return {status:'review_needed',issues:[{code:'GENERAL_MODEL_RESPONSE_INVALID',subjectId:null}],pending:[],canSave:false,canApprove:false,canSaveDraft:false};
 }
}
// Deliberate allowlist, not a spread of internal ledger state. In particular
// the request body, owner data, approval internals and claim token stay server-side.
function publicView(state,snapshot=state.snapshot){
 const {requestId,runId,receipt,result,timing}=state;
 const binding=previewBinding(snapshot);
 return {mode:'rehearsal',requestId,runId,status:state.status,locked:state.snapshot?.status==='preview',
  binding,inputFingerprint:binding?.inputFingerprint??null,requestFingerprint:binding?.requestFingerprint??null,
  contractGaps:snapshot?.contractGaps??[],
  taskIdentity:snapshot?.taskIdentity??null,
  receipt:receipt===null?null:{receiptId:receipt.receiptId,scope:receipt.scope,issuedAt:receipt.issuedAt},
  result,review:resultReview(snapshot,result),timing,networkExecuted:false,dispatchApproved:false};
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
function fixtureSelector(single,byFingerprint){
 if(byFingerprint===undefined){const fixture=syntheticFixture(single);return ()=>fixture}
 if(single!==undefined||byFingerprint===null||typeof byFingerprint!=='object'||Array.isArray(byFingerprint))throw fail('REHEARSAL_SYNTHETIC_FIXTURE_REQUIRED');
 const fixtures=new Map(Object.entries(byFingerprint).map(([key,value])=>{
  if(!/^[a-f0-9]{64}$/.test(key))throw fail('REHEARSAL_SYNTHETIC_FIXTURE_REQUIRED');
  return [key,syntheticFixture(value)];
 }));
 return fingerprint=>{
  if(!fixtures.has(fingerprint))throw fail('REHEARSAL_SYNTHETIC_FIXTURE_MISSING');
  return fixtures.get(fingerprint);
 };
}
function ownerAccess(records,model,fixtureFor){
 function current(input){
  const state=records.recover(input?.requestId);
  if(state.snapshot?.status==='preview'){
   if(hashInput(state.snapshot.input)!==hashInput(input))throw locked();
   return {state,snapshot:state.snapshot};
  }
  return {state,snapshot:buildGeneralCalibrationPreview(input,{model,runId:state.runId,createdAt:state.timing.createdAt})};
 }
 function preview(input){
  const {state,snapshot}=current(input);
  if(state.snapshot?.status==='preview')return publicView(state);
  return publicView({...state,status:snapshot.status},snapshot);
 }
 function finalize(input,expected){
  const {state,snapshot}=current(input);
  requireBinding(expected,snapshot);
  if(snapshot.status!=='preview')return publicView({...state,status:snapshot.status},snapshot);
  return publicView(records.lockSnapshot(snapshot));
 }
 function rehearse(requestId,expected){
  const state=records.recover(requestId);
  requireBinding(expected,state.snapshot);
  if(state.receipt!==null&&state.status!=='rehearsal_receipted')return publicView(state);
  return execute(state,expected);
 }
 function execute(state,expected){
  const {requestId}=state;
  if(state.snapshot?.status!=='preview')throw fail('REHEARSAL_LEDGER_CONFLICT');
  const fixture=fixtureFor(state.snapshot.requestFingerprint);
  // Receipt only for the locked request. The ledger rejects needs_contract,
  // rejects a stale binding and atomically admits only one claimant.
  const {receipt}=records.receipt(requestId,expected);
  const claim=records.claim(requestId,receipt.receiptId);
  if(!claim.claimed)return publicView(claim);
  return publicView(records.complete(requestId,receipt.receiptId,claim.claimToken,fixture));
 }
 return Object.freeze({createSession:()=>publicView(records.createSession()),preview,finalize,rehearse,
  recover:requestId=>publicView(records.recover(requestId)),trips:records.trips});
}
export function openGeneralCalibrationRehearsalAccess(directory,{testOnly=false,reopen=false,clock=Date.now,model,syntheticResponse,syntheticResponses}={}){
 if(testOnly!==true)throw fail('REHEARSAL_LEDGER_TEST_ONLY');
 if(typeof model!=='string'||!model.trim())throw fail('GENERAL_CALIBRATION_MODEL_REQUIRED');
 const fixtureFor=fixtureSelector(syntheticResponse,syntheticResponses);
 const ledger=openGeneralCalibrationRehearsalLedger(directory,{testOnly,reopen,clock});
 return Object.freeze({forOwner:owner=>ownerAccess(ledger.forOwner(owner),model,fixtureFor),close:()=>ledger.close()});
}
