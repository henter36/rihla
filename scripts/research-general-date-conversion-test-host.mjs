// Private bridge for the existing --test-answer owner host only. The browser
// supplies dates and previously returned bindings, never a grant, wire body,
// model, rates, raw response, or transport. No provider implementation here.
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {generalOperatorEstimate,generalOperatorGrant,generalOperatorRates} from '../server/reference-general-operator-budget.mjs';
import {travelerDateConversionCommand} from '../server/reference-traveler-date-conversion.mjs';
import {recoverDateConversionResult} from '../server/reference-traveler-date-conversion-result.mjs';
import {fail,jsonHash,uuid} from '../server/reference-general-rehearsal-record.mjs';
import {syntheticTravelerAnswerTransport} from './research-general-traveler-answer-fixture.mjs';

const refused=()=>fail('GENERAL_OPERATOR_CONVERSION_TEST_HOST_REQUIRED');
const invalid=()=>fail('REFERENCE_CONVERSION_INVALID');
const stale=()=>fail('REFERENCE_CONVERSION_STALE');
const missing=()=>fail('GENERAL_TRIP_NOT_FOUND');
const conflict=()=>fail('GENERAL_TRIP_CONFLICT');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function exact(v,keys){
 return v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
}
function sourceRef(source){
 return {tripId:source.tripId,baseRevision:source.baseRevision,requestId:source.requestId};
}
function comparisonView(result){
 const {status,requestId,source,canApprove,bookingExecuted}=result;
 const base={status,requestId,source:sourceRef(source),canApprove,bookingExecuted};
 if(status!=='date_conversion_projected')return {...base,...(result.reason?{reason:result.reason}:{})};
 return {...base,previous:result.previous,proposed:result.proposed,review:result.review,acceptedEdits:result.acceptedEdits};
}
function stateView(host,state){
 // Project the very same checked canonical state, not a second ledger
 // lookup that might observe a concurrent new claim between the reads.
 const comparison=comparisonView(recoverDateConversionResult(host.directory,state));
 const status=comparison.status==='date_conversion_projected'?'date_conversion_completed':state.status;
 return {status,requestId:state.requestId,source:sourceRef(state.snapshot.source),
  snapshotFingerprint:state.snapshot.snapshotFingerprint,receipt:state.receipt?{receiptId:state.receipt.receiptId,scope:state.receipt.scope}:null,
  comparison,dispatchApproved:false,networkExecuted:false,bookingExecuted:false};
}
function prepare(api,value){
 if(!exact(value,['tripId','baseRevision','startDate','endDate']))throw invalid();
 // Check the shape before allocating a real session, then use the session
 // issued by the existing owner ledger. No client controls its identity.
 travelerDateConversionCommand({...value,requestId:randomUUID()});
 const command={...value,requestId:api.createSession().requestId};
 const candidate=api.trips.prepareDateConversion(command);
 const draft=api.prepareDateConversionRequest(command,candidate.candidateFingerprint);
 return {status:draft.status,command,source:sourceRef(draft.source),candidateFingerprint:draft.candidateFingerprint,
  snapshotFingerprint:draft.snapshotFingerprint,selection:draft.selection,estimate:draft.estimate,dispatchApproved:false,networkExecuted:false,bookingExecuted:false};
}
function lock(api,host,value){
 if(!exact(value,['command','candidateFingerprint','snapshotFingerprint'])||!digest(value.candidateFingerprint)||!digest(value.snapshotFingerprint))throw invalid();
 const command=travelerDateConversionCommand(value.command);
 return stateView(host,api.lockDateConversionRequest(command,value.candidateFingerprint,value.snapshotFingerprint));
}
function approvalView(receipt){
 // Archive digests and original response are not sent to the browser. All
 // comparison content and findings remain available for the private UI.
 const {archive,...view}=receipt;
 return view;
}
function hostPolicy(setup,clock){
 const {directory,owner,options}=setup;
 if(setup.testOnly!==true||setup.recoveryOnly===true||options?.testOnly!==true||options.liveEnabled===true||
  options.recoveryOnly===true||options.travelerAnswer!==true||options.model!=='synthetic-only')throw refused();
 const model=options.model,env={RIHLA_OPENAI_RATES_JSON:options.env?.RIHLA_OPENAI_RATES_JSON},rates=generalOperatorRates(env,model);
 const policy=generalOperatorGrant(options.grant,{testOnly:true,model,rates,directory});
 if(owner!==policy.ownerId||Object.hasOwn(policy,'taskFingerprint')||Object.hasOwn(policy,'conversionLogicalFingerprint'))throw refused();
 return {directory,owner,model,env,rates,policy,clock};
}
function independentGrant(host,draft){
 const {policy,rates,clock,owner,directory,model}=host,now=clock();
 // Only the configured synthetic test envelope supplies rates/limits. It is
 // not the consumed source grant's authority. The new grant is exact and
 // independently recorded; no live grant construction or provider call.
 const estimate=generalOperatorEstimate(draft.requestBody,rates,policy.inputTokenAllowance);
 if(!estimate||estimate.reservedMicros>policy.perRequestMicros||estimate.reservedMicros>policy.totalMicros||
  now<policy.approvedAt||now>=policy.expiresAt||draft.requestBody.model!==model)throw fail('GENERAL_OPERATOR_BUDGET_EXCEEDED');
 return {grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-date-conversion-host-only',
  model,approvedAt:now,expiresAt:policy.expiresAt,maxRequests:1,perRequestMicros:estimate.reservedMicros,totalMicros:estimate.reservedMicros,
  inputTokenAllowance:policy.inputTokenAllowance,timeoutMs:policy.timeoutMs,requestFingerprints:[draft.requestFingerprint],
  ratesFingerprint:jsonHash(rates),taskFingerprint:draft.taskIdentity.fingerprint,conversionLogicalFingerprint:draft.logicalFingerprint};
}
async function run(api,host,value){
 if(!exact(value,['requestId','snapshotFingerprint'])||!uuid(value.requestId)||!digest(value.snapshotFingerprint))throw invalid();
 const state=api.recoverDateConversionRequest(value.requestId),draft=state.snapshot;
 if(draft.snapshotFingerprint!==value.snapshotFingerprint)throw stale();
 // The durable receipt is read first, even if the temporary test envelope
 // has expired. Never register a second grant for an already claimed result.
 if(state.receipt!==null)return stateView(host,state);
 const grant=independentGrant(host,draft);
 const access=openGeneralOperatorAccess(host.directory,{testOnly:true,reopen:true,travelerAnswer:true,model:host.model,
  env:host.env,clock:host.clock,grant,testTransport:syntheticTravelerAnswerTransport});
 try{
  const conversion=access.forOwner(host.owner);
  return stateView(host,await conversion.runDateConversion(state.requestId,draft.snapshotFingerprint));
 }finally{access.close()}
}
function currentDateContext(input,trip){
 if(input?.requestId!==trip.requestId)throw conflict();
 return {requestId:input.requestId,startDate:input.startDate??null,endDate:input.endDate??null};
}
function convertedDateContext(api,source,trip){
 const from=trip.convertedFrom,state=api.recoverDateConversionRequest(trip.requestId),bound=state.snapshot.source,receipt=state.receipt;
 if(!from||!receipt||from.requestId!==source.requestId||from.receiptId!==source.receipt.receiptId||
  state.requestId!==trip.requestId||state.status!=='date_conversion_completed'||receipt.receiptId!==trip.receiptId||
  bound.tripId!==trip.id||bound.requestId!==source.requestId||bound.receiptId!==source.receipt.receiptId||
  bound.baseRevision!==from.revision||trip.revision<=from.revision)throw conflict();
 const context=currentDateContext(receipt.conversion.input,trip);
 if(context.startDate!==trip.startDate||context.endDate!==trip.endDate)throw conflict();
 return context;
}
// The owner session supplies sourceRequestId from its authenticated binding,
// never from a browser body. listForRequest checks the durable source link
// and resolves the actual trip revision even after the request ID changes.
function readSavedForSource(api,sourceRequestId,tripId,expectedRevision){
 if(!uuid(sourceRequestId)||!uuid(tripId)||expectedRevision!==undefined&&
  (!Number.isSafeInteger(expectedRevision)||expectedRevision<2))throw invalid();
 const source=api.recover(sourceRequestId);
 if(source.status!=='completed'||!source.receipt)throw missing();
 const matches=api.trips.listForRequest(source.requestId).filter(trip=>trip.id===tripId);
 if(matches.length!==1||matches[0].status!=='projected')throw missing();
 const [trip]=matches;
 if(expectedRevision!==undefined&&trip.revision!==expectedRevision)throw stale();
 let dateContext;
 if(trip.requestId===source.requestId){
  if(trip.receiptId!==source.receipt.receiptId)throw conflict();
  dateContext=currentDateContext(api.result(source.requestId).context?.input,trip);
 }else dateContext=convertedDateContext(api,source,trip);
 return {sourceRequestId:source.requestId,currentRequestId:trip.requestId,trip,dateContext};
}
function conversionApi(api,host){
 return Object.freeze({
  prepare:value=>prepare(api,value),lock:value=>lock(api,host,value),
  run:value=>run(api,host,value),
  recover:id=>stateView(host,api.recoverDateConversionRequest(id)),
  readSavedForSource:(sourceRequestId,tripId,expectedRevision)=>readSavedForSource(api,sourceRequestId,tripId,expectedRevision),
  previewApproval:command=>approvalView(api.trips.previewDateConversionApproval(command)),
  approve:value=>{
   if(!exact(value,['command','previewFingerprint'])||!digest(value.previewFingerprint))throw invalid();
   return api.trips.approveDateConversion(value.command,value.previewFingerprint);
  }
 });
}
// Only the explicit synthetic launcher attaches this private Node adapter.
// The existing owner session still owns access and its lifetime.
export function attachDateConversionTestHost(access,setup,{clock=Date.now}={}){
 const host=hostPolicy(setup,clock);
 return Object.freeze({
  forOwner(owner){
   const api=access.forOwner(owner);
   return owner===host.owner?Object.freeze({...api,dateConversion:conversionApi(api,host)}):api;
  },
  close:()=>access.close()
 });
}
