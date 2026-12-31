// Estimate and reserve in integer USD micros; this is not the provider invoice.
// The operator supplies rates and a conservative allowance for all input
// including search context. Never infer a monetary approval from dailyLimit.
import {openAIRate} from './provider-meter.mjs';
import {fail,jsonHash,uuid} from './reference-general-rehearsal-record.mjs';
import {buildGeneralCalibrationPreview} from './reference-general-calibration-input.mjs';
import {randomUUID} from 'node:crypto';
import {travelerAnswerTaskDefinition} from './reference-traveler-answer-definition.mjs';
import {travelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';

const invalid=()=>fail('GENERAL_OPERATOR_APPROVAL_INVALID');
const positive=v=>Number.isSafeInteger(v)&&v>0;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const label=v=>typeof v==='string'&&v.trim().length>0;
const keys=['grantId','scope','storageDirectory','ownerId','decisionRef','model','approvedAt','expiresAt','maxRequests',
 'perRequestMicros','totalMicros','inputTokenAllowance','timeoutMs','requestFingerprints','ratesFingerprint'];
// A native live grant is deliberately not the older unbounded or batch
// authorization. The exact request and task definition must both match.
export function isSingleTravelerAnswerGrant(grant){
 return grant!=null&&grant.taskFingerprint===travelerAnswerTaskDefinition().fingerprint&&grant.maxRequests===1&&
  Array.isArray(grant.requestFingerprints)&&grant.requestFingerprints.length===1&&digest(grant.requestFingerprints[0]);
}
// A conversion may execute only on the synthetic operator. Both its exact
// task/body and its source-specific logical identity need independent authority.
export function isSingleDateConversionTestGrant(grant){
 return grant?.scope==='operator_test'&&digest(grant.taskFingerprint)&&digest(grant.conversionLogicalFingerprint)&&
  grant.maxRequests===1&&Array.isArray(grant.requestFingerprints)&&grant.requestFingerprints.length===1&&digest(grant.requestFingerprints[0]);
}
export function requireGeneralOperatorTaskGrant(grant,{testOnly,travelerAnswer}){
 if(Object.hasOwn(grant??{},'conversionLogicalFingerprint')){
  if(!testOnly||!travelerAnswer||!isSingleDateConversionTestGrant(grant))throw fail('GENERAL_OPERATOR_APPROVAL_REQUIRED');
  return;
 }
 const native=Object.hasOwn(grant??{},'taskFingerprint');
 if(native&&(!travelerAnswer||!isSingleTravelerAnswerGrant(grant))||!testOnly&&travelerAnswer&&!native)throw fail('GENERAL_OPERATOR_APPROVAL_REQUIRED');
}
export function generalOperatorGrant(value,{testOnly,model,rates,directory}){
 const native=Object.hasOwn(value??{},'taskFingerprint'),conversion=Object.hasOwn(value??{},'conversionLogicalFingerprint');
 if(!value||Object.keys(value).length!==keys.length+Number(native)+Number(conversion)||!keys.every(k=>Object.hasOwn(value,k))||
  conversion&&(!testOnly||!isSingleDateConversionTestGrant(value))||!conversion&&native&&!isSingleTravelerAnswerGrant(value))throw invalid();
 const g=structuredClone(value);
 if(!uuid(g.grantId)||g.scope!==(testOnly?'operator_test':'operator_live')||g.storageDirectory!==directory||!label(g.ownerId)||!label(g.decisionRef)||
  g.model!==model||!positive(g.approvedAt)||!positive(g.expiresAt)||g.expiresAt<=g.approvedAt||
  !positive(g.maxRequests)||!positive(g.perRequestMicros)||!positive(g.totalMicros)||g.perRequestMicros>g.totalMicros||
  !positive(g.inputTokenAllowance)||!positive(g.timeoutMs)||g.timeoutMs>2147483647||g.ratesFingerprint!==jsonHash(rates))throw invalid();
 if(g.requestFingerprints!==null&&(!Array.isArray(g.requestFingerprints)||!g.requestFingerprints.length||
  !g.requestFingerprints.every(v=>digest(v))||new Set(g.requestFingerprints).size!==g.requestFingerprints.length||
  g.maxRequests>g.requestFingerprints.length))throw invalid();
 return Object.freeze(g);
}
export function generalOperatorEstimate(body,rates,inputTokenAllowance){
 if(!rates||!positive(inputTokenAllowance)||!positive(body.max_output_tokens)||!positive(body.max_tool_calls))return null;
 const initialBytes=Buffer.byteLength(JSON.stringify(body),'utf8');
 if(initialBytes>inputTokenAllowance)return null;
 const inputMicros=inputTokenAllowance*Math.max(rates.inputUsdPerMillion,rates.cachedUsdPerMillion);
 const outputMicros=body.max_output_tokens*rates.outputUsdPerMillion;
 const searchMicros=body.max_tool_calls*rates.searchUsdPerCall*1000000;
 const reservedMicros=Math.ceil(inputMicros+outputMicros+searchMicros);
 if(!Number.isSafeInteger(reservedMicros)||reservedMicros<0)return null;
 return {currency:'USD',reservedMicros,estimatedUsd:reservedMicros/1000000,inputTokenAllowance,
  initialBytes,maxOutputTokens:body.max_output_tokens,maxToolCalls:body.max_tool_calls,notInvoice:true};
}
export function generalOperatorRates(env,model){
 const rates=openAIRate(env,model);
 if(!rates)throw fail('GENERAL_OPERATOR_RATES_REQUIRED');
 return Object.freeze(rates);
}
// Batch preparation is a dry run only. Runtime does not read scenario files
// or restrict requests to this manifest. Exact body fingerprints are stable
// across new session UUIDs. The owner may authorize a batch separately.
export function prepareGeneralOperatorBatch(forms,{model,rates,inputTokenAllowance,createdAt=Date.now()}){
 const rows=forms.map(({label,input})=>{
  const snapshot=buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model,runId:randomUUID(),createdAt});
  return {label,requestFingerprint:snapshot.requestFingerprint,
   limits:{maxOutputTokens:snapshot.requestBody.max_output_tokens,maxToolCalls:snapshot.requestBody.max_tool_calls,initialBytes:Buffer.byteLength(JSON.stringify(snapshot.requestBody),'utf8')},
   estimate:generalOperatorEstimate(snapshot.requestBody,rates,inputTokenAllowance)};
 });
 if(new Set(rows.map(r=>r.requestFingerprint)).size!==rows.length)throw invalid();
 const totalMicros=rows.every(r=>r.estimate!==null)?rows.reduce((n,r)=>n+r.estimate.reservedMicros,0):null;
 return {model,rows,totalMicros,estimatedUsd:totalMicros===null?null:totalMicros/1000000,
  ratesFingerprint:rates?jsonHash(rates):null,dispatchApproved:false,networkExecuted:false};
}

// One arbitrary traveler form, not a scenario registry. No receipt, approval,
// credential, database, or network. A flexible date anchor is time-sensitive;
// the exact fingerprint is checked against the real web session at claim.
export function prepareTravelerAnswerRequest(form,{model,rates,inputTokenAllowance,createdAt=Date.now()}){
 const legacy=buildGeneralCalibrationPreview({...form,requestId:randomUUID()},{model,runId:randomUUID(),createdAt});
 const snapshot=travelerAnswerSnapshot(legacy),estimate=generalOperatorEstimate(snapshot.requestBody,rates,inputTokenAllowance);
 return {model,taskFingerprint:snapshot.taskIdentity.fingerprint,requestFingerprint:snapshot.requestFingerprint,
  requestReferenceDate:snapshot.context.requestReferenceDate??null,
  estimate,ratesFingerprint:rates?jsonHash(rates):null,dispatchApproved:false,networkExecuted:false};
}
