// Trusted Node coordinator, not a production route. The browser may not
// supply a grant, model, raw body, result, or transport.
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {inputFingerprint} from './reference-general-input-canonical.mjs';
import {reviewGeneralJourneyResponse} from './reference-general-journey-review.mjs';
import {openGeneralOperatorLedger} from './reference-general-operator-ledger.mjs';
import {generalOperatorEstimate,generalOperatorGrant,generalOperatorRates} from './reference-general-operator-budget.mjs';
import {join} from 'node:path';
import {liveGeneralOperatorConfiguration,readGeneralOperatorApproval,prepareGeneralOperatorMeters} from './reference-general-operator-approval.mjs';
import {requestGeneralOperatorPlan} from './providers.mjs';
import {reportedOpenAIUsage} from './provider-meter.mjs';
import {fail,jsonHash,matchesBinding,uuid} from './reference-general-rehearsal-record.mjs';

const stale=()=>fail('REHEARSAL_PREVIEW_STALE');
function previewBinding(snapshot){
 if(!snapshot)return null;
 const {requestId,runId,inputFingerprint,requestFingerprint}=snapshot;
 return {requestId,runId,inputFingerprint,requestFingerprint,snapshotFingerprint:jsonHash(snapshot)};
}
function originalReview(state){
 if(!state.result)return null;
 try{return reviewGeneralJourneyResponse(state.snapshot,state.result.response)}
 catch{return {status:'review_needed',issues:[{code:'GENERAL_MODEL_RESPONSE_INVALID',subjectId:null}],pending:[],canSave:false,canApprove:false,canSaveDraft:false}}
}
function publicReview(state){
 const checked=originalReview(state);
 if(!checked)return null;
 const {claims,...review}=checked;
 return review;
}
function networkStatus(state,testOnly){
 if(testOnly||!state.receipt)return false;
 if(state.result||state.diagnostic?.providerRequestId||state.diagnostic?.httpStatus)return true;
 return null; // a claimed call with no response has unknown execution
}
function view(state,{testOnly,grant,rates},snapshot=state.snapshot){
 const binding=previewBinding(snapshot),receipt=state.receipt;
 const estimate=receipt?.estimate??(snapshot&&grant?generalOperatorEstimate(snapshot.requestBody,rates,grant.inputTokenAllowance):null);
 return {mode:'operator',requestId:state.requestId,runId:state.runId,status:state.status,locked:state.snapshot!==null,
  binding,inputFingerprint:binding?.inputFingerprint??null,requestFingerprint:binding?.requestFingerprint??null,
  contractGaps:snapshot?.contractGaps??[],taskIdentity:snapshot?.taskIdentity??null,estimate,
  receipt:receipt?{receiptId:receipt.receiptId,scope:receipt.scope,issuedAt:receipt.issuedAt,estimate:receipt.estimate}:null,
  result:state.result,review:publicReview(state),diagnostic:state.diagnostic,timing:state.timing,
  dispatchApproved:!testOnly&&receipt!==null,networkExecuted:networkStatus(state,testOnly)};
}
function ownerAccess(records,policy){
 const {model,rates,testOnly,transport}=policy;
 const publicView=(state,snapshot)=>view(state,policy,snapshot);
 function current(input){
  const state=records.recover(input?.requestId);
  if(state.snapshot!==null){
   if(inputFingerprint(input)!==state.snapshot.inputFingerprint)throw fail('GENERAL_CALIBRATION_INPUT_LOCKED');
   return {state,snapshot:state.snapshot};
  }
  return {state,snapshot:buildGeneralCalibrationPreview(input,{model,runId:state.runId,createdAt:state.timing.createdAt})};
 }
 function preview(input){
  const {state,snapshot}=current(input);
  return publicView(state.snapshot?state:{...state,status:snapshot.status},snapshot);
 }
 function finalize(input,expected){
  const {snapshot}=current(input);
  if(!matchesBinding(expected,previewBinding(snapshot)))throw stale();
  return publicView(records.lockSnapshot(snapshot));
 }
 function result(id){
  const state=records.recover(id),review=originalReview(state);
  return {claims:review?.claims??null,context:{input:state.snapshot?.input??null},
   review:publicReview(state),response:state.result?.response??null};
 }
 async function execute({state,claimToken,preserve}){
  const id=state.requestId;
  let diagnostic=null,archived=false,persisted=false,usageAttemptId=null;
  // No diagnostic/result database write before the exact complete response
  // is archived. The initial claim and financial reservation precede dispatch.
  const onDiagnostic=value=>{diagnostic={outcome:value.outcome,providerRequestId:value.providerRequestId??null,httpStatus:value.httpStatus??null,
   ...(value.failureStage?{failureStage:value.failureStage,transportErrorCode:value.transportErrorCode??null}:{})}};
  const onMeterAttempt=id=>{if(uuid(id))usageAttemptId=id};
  const onRawResponse=(bytes,metadata)=>{
   preserve(bytes,metadata);archived=true;
  };
  const onResponse=raw=>{
   if(!archived){
    if(!testOnly)throw fail('GENERAL_OPERATOR_ARCHIVE_INVALID');
    onRawResponse(Buffer.from(JSON.stringify(raw),'utf8'),diagnostic);
   }
   records.complete(id,claimToken,raw);persisted=true;
  };
  try{
   const raw=await transport(state.snapshot.requestBody,{receipt:state.receipt,onDiagnostic,onRawResponse,onResponse,onMeterAttempt});
   if(!persisted)onResponse(raw);
   const measured=reportedOpenAIUsage(raw,rates,'discovery');
   const budgetOverrun=measured.estimatedUsd!==null&&measured.estimatedUsd>state.receipt.estimate.estimatedUsd;
   records.diagnostic(id,claimToken,{...(diagnostic??{outcome:testOnly?'synthetic_response':'response_received',providerRequestId:null,httpStatus:null}),
    ...(usageAttemptId?{usageAttemptId}:{}),reportedUsage:measured,budgetOverrun,billingReviewRequired:measured.estimatedUsd===null||budgetOverrun});
  }catch(error){
   // Even a pre-dispatch refusal or a crashed response leaves the claim
   // reserved. Never disguise an unknown outcome as approval to retry.
   records.diagnostic(id,claimToken,{...(diagnostic??{outcome:'execution_unknown',providerRequestId:null,httpStatus:null}),...(usageAttemptId?{usageAttemptId}:{}),billingReviewRequired:true,
    errorCode:typeof error?.code==='string'&&/^[A-Z_]{1,80}$/.test(error.code)?error.code:'GENERAL_OPERATOR_EXECUTION_UNKNOWN'});
  }
  return publicView(records.recover(id));
 }
 async function run(id,expected){
  const claim=records.claim(id,expected);
  if(!claim.claimed)return publicView(claim.state);
  return execute(claim);
 }
 return Object.freeze({createSession:()=>publicView(records.createSession()),preview,finalize,run,
  recover:id=>publicView(records.recover(id)),result,trips:records.trips});
}
export function openGeneralOperatorAccess(directory,{testOnly=false,liveEnabled=false,reopen=false,recoveryOnly=false,
 model,env=process.env,grant:givenGrant,testTransport,clock=Date.now}={}){
 if(typeof testOnly!=='boolean'||typeof liveEnabled!=='boolean'||testOnly===liveEnabled||typeof model!=='string'||!model.trim())throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(!testOnly&&(givenGrant!==undefined||testTransport!==undefined))throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(recoveryOnly&&!reopen)throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 const config={...env}; // snapshot trusted process configuration once
 let rates=null,grant=null,transport=null,validateGrant;
 if(!recoveryOnly){
  rates=generalOperatorRates(config,model);
  const value=testOnly?givenGrant:liveGeneralOperatorConfiguration(directory,config,model);
  grant=generalOperatorGrant(value,{testOnly,model,rates,directory});
  if(testOnly){
   if(typeof testTransport!=='function'||testTransport===globalThis.fetch)throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
   transport=(body,callbacks)=>testTransport(structuredClone(body),callbacks);
  }else{
   config.RIHLA_OPERATIONS_DB=join(directory,'general-operator-operations.sqlite');
   validateGrant=()=>{
    if(jsonHash(readGeneralOperatorApproval(directory))!==jsonHash(grant))throw fail('GENERAL_OPERATOR_APPROVAL_REQUIRED');
    prepareGeneralOperatorMeters(directory);
   };
   transport=(body,callbacks)=>requestGeneralOperatorPlan(body,{env:config,...callbacks});
  }
 }
 const ledger=openGeneralOperatorLedger(directory,{testOnly,liveEnabled,reopen,grant,rates,validateGrant,clock});
 const policy={model,grant,rates,testOnly,transport};
 return Object.freeze({forOwner:owner=>ownerAccess(ledger.forOwner(owner),policy),close:()=>ledger.close()});
}
