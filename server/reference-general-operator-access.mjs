// Trusted Node coordinator, not a production route. The browser may not
// supply a grant, model, raw body, result, or transport.
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {inputFingerprint} from './reference-general-input-canonical.mjs';
import {reviewGeneralJourneyResponse} from './reference-general-journey-review.mjs';
import {openGeneralOperatorLedger} from './reference-general-operator-ledger.mjs';
import {generalOperatorEstimate,generalOperatorGrant,generalOperatorRates,requireGeneralOperatorTaskGrant} from './reference-general-operator-budget.mjs';
import {join} from 'node:path';
import {liveGeneralOperatorConfiguration,readGeneralOperatorApproval,prepareGeneralOperatorMeters} from './reference-general-operator-approval.mjs';
import {requestGeneralOperatorPlan} from './providers.mjs';
import {reportedOpenAIUsage} from './provider-meter.mjs';
import {fail,jsonHash,matchesBinding,uuid} from './reference-general-rehearsal-record.mjs';
import {isTravelerAnswerSnapshot,travelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {ingestTravelerAnswerPublicPlaces} from './model-public-venue-ingest.mjs';
import {readSavedForSource} from './reference-general-source-readback.mjs';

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
function answerReview(answer){
 if(!answer)return null;
 if(answer.status!=='projected')return {status:'review_needed',issues:[{code:answer.reason??'GENERAL_MODEL_RESPONSE_INVALID',subjectId:null}],pending:[],canSave:false,canApprove:false,canSaveDraft:false};
 return {status:answer.review.conflicts.length?'review_needed':'conditional',issues:answer.review.conflicts,pending:answer.review.unresolved,canSave:false,canApprove:false,canSaveDraft:true};
}
function view(state,{testOnly,grant,rates},snapshot=state.snapshot,answer=null){
 const binding=previewBinding(snapshot),receipt=state.receipt;
 const estimate=receipt?.estimate??(snapshot&&grant?generalOperatorEstimate(snapshot.requestBody,rates,grant.inputTokenAllowance):null);
 return {mode:'operator',requestId:state.requestId,runId:state.runId,status:state.status,locked:state.snapshot!==null,
  binding,inputFingerprint:binding?.inputFingerprint??null,requestFingerprint:binding?.requestFingerprint??null,
  contractGaps:snapshot?.contractGaps??[],taskIdentity:snapshot?.taskIdentity??null,estimate,
  receipt:receipt?{receiptId:receipt.receiptId,scope:receipt.scope,issuedAt:receipt.issuedAt,estimate:receipt.estimate}:null,
  result:state.result,review:isTravelerAnswerSnapshot(snapshot)?answerReview(answer):publicReview(state),diagnostic:state.diagnostic,timing:state.timing,
  dispatchApproved:!testOnly&&receipt!==null,networkExecuted:networkStatus(state,testOnly)};
}
// One request's already collected, independent public pages. The callback
// exists only on the trusted synthetic transport, never the browser or GPT.
// No new fetch, no ingestion from an uncommitted response, and no retry on
// recovery: the private archive and trip remain authoritative.
function nativeLibraryIntake(libraryIndex,enabled){
 if(!enabled||!libraryIndex)return null;
 let pages;
 return {
  capture(value){
   try{pages=structuredClone(value)}catch{pages=undefined}
  },
  complete(state){
   if(pages===undefined||!state?.result)return;
   ingestTravelerAnswerPublicPlaces({snapshot:state.snapshot,raw:state.result.response,publicSourcePages:pages,libraryIndex});
  }
 };
}
function ownerAccess(records,policy){
 const {model,rates,testOnly,transport,travelerAnswer,libraryIndex}=policy;
 const publicView=(state,snapshot)=>view(state,policy,snapshot,isTravelerAnswerSnapshot(state.snapshot)&&state.result?records.answerResult(state.requestId):null);
 function current(input){
  const state=records.recover(input?.requestId);
  if(state.snapshot!==null){
   if(inputFingerprint(input)!==state.snapshot.inputFingerprint)throw fail('GENERAL_CALIBRATION_INPUT_LOCKED');
   return {state,snapshot:state.snapshot};
  }
  const legacy=buildGeneralCalibrationPreview(input,{model,runId:state.runId,createdAt:state.timing.createdAt});
  return {state,snapshot:travelerAnswer?travelerAnswerSnapshot(legacy,{libraryIndex}):legacy};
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
  const state=records.recover(id);
  if(isTravelerAnswerSnapshot(state.snapshot)){
   const answer=records.answerResult(id);
   return {claims:null,context:{input:state.snapshot.input},review:answerReview(answer),response:state.result?.response??null,
    travelerAnswer:answer?.status==='projected'?{status:answer.status,requestId:state.requestId,revision:1,view:answer.view,review:answer.review}:null};
  }
  const review=originalReview(state);
  return {claims:review?.claims??null,context:{input:state.snapshot?.input??null},
   review:publicReview(state),response:state.result?.response??null};
 }
 async function execute({state,claimToken,preserve},{complete=records.complete,recover=records.recover,display=publicView,requireRaw=false}={}){
  const id=state.requestId;
  let diagnostic=null,archived=false,completion=null,usageAttemptId=null;
  const intake=nativeLibraryIntake(libraryIndex,testOnly&&isTravelerAnswerSnapshot(state.snapshot));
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
    if(!testOnly||requireRaw)throw fail('GENERAL_OPERATOR_ARCHIVE_INVALID');
    onRawResponse(Buffer.from(JSON.stringify(raw),'utf8'),diagnostic);
   }
   completion=complete(id,claimToken,raw);
  };
  try{
   const raw=await transport(state.snapshot.requestBody,{receipt:state.receipt,onDiagnostic,onRawResponse,onResponse,onMeterAttempt,
    ...(intake?{onPublicSourcePages:intake.capture}:{})});
   if(!completion)onResponse(raw);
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
  intake?.complete(completion);
  return display(recover(id));
 }
 async function run(id,expected){
  const claim=records.claim(id,expected);
  if(!claim.claimed)return publicView(claim.state);
  return execute(claim);
 }
 async function runDateConversion(id,expected){
  const claim=records.claimDateConversion(id,expected);
  if(!claim.claimed)return claim.state;
  return execute(claim,{complete:records.completeDateConversion,recover:records.recoverDateConversion,display:state=>state,requireRaw:true});
 }
 // Separate private entry, not a route or ordinary finalized snapshot.
 const conversionSettings={model,rates,inputTokenAllowance:policy.grant?.inputTokenAllowance};
 const prepareDateConversionRequest=(command,expected)=>records.trips.prepareDateConversionRequest(command,expected,conversionSettings);
 const lockDateConversionRequest=(command,candidate,snapshot)=>records.trips.lockDateConversionRequest(command,candidate,snapshot,conversionSettings);
 const api={createSession:()=>publicView(records.createSession()),preview,finalize,run,prepareDateConversionRequest,lockDateConversionRequest,runDateConversion,
  recoverDateConversionRequest:records.trips.recoverDateConversionRequest,dateConversionResult:records.dateConversionResult,
  recover:id=>publicView(records.recover(id)),result,trips:records.trips};
 return Object.freeze({...api,readSavedForSource:(sourceRequestId,tripId,expectedRevision)=>readSavedForSource(api,sourceRequestId,tripId,expectedRevision)});
}
export function openGeneralOperatorAccess(directory,{testOnly=false,liveEnabled=false,reopen=false,recoveryOnly=false,
 model,env=process.env,grant:givenGrant,testTransport,clock=Date.now,travelerAnswer=false,libraryIndex}={}){
 if(typeof testOnly!=='boolean'||typeof liveEnabled!=='boolean'||testOnly===liveEnabled||typeof model!=='string'||!model.trim())throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(typeof travelerAnswer!=='boolean'||travelerAnswer&&!testOnly&&!reopen)throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(libraryIndex!==undefined&&(!testOnly||!travelerAnswer))throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(!testOnly&&(givenGrant!==undefined||testTransport!==undefined))throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 if(recoveryOnly&&!reopen)throw fail('GENERAL_OPERATOR_MODE_REQUIRED');
 const config={...env}; // snapshot trusted process configuration once
 let rates=null,grant=null,transport=null,validateGrant;
 if(!recoveryOnly){
  rates=generalOperatorRates(config,model);
  const value=testOnly?givenGrant:liveGeneralOperatorConfiguration(directory,config,model);
  grant=generalOperatorGrant(value,{testOnly,model,rates,directory});
  requireGeneralOperatorTaskGrant(grant,{testOnly,travelerAnswer});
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
 const policy={model,grant,rates,testOnly,transport,travelerAnswer,libraryIndex};
 return Object.freeze({forOwner:owner=>ownerAccess(ledger.forOwner(owner),policy),close:()=>ledger.close()});
}


