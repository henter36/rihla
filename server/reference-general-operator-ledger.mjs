// Isolated durable operator ledger. A claim and the estimated budget
// reservation are committed in ONE transaction before any provider call.
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorDatabase} from './reference-general-rehearsal-db.mjs';
import {binding,checkedSnapshot,fail,hashText,jsonHash,matchesBinding,storedJson,uuid} from './reference-general-rehearsal-record.mjs';
import {generalOperatorTripAccess} from './reference-general-operator-trips.mjs';
import {operatorTravelerAnswer} from './reference-traveler-trip-store.mjs';
import {generalOperatorEstimate,isSingleTravelerAnswerGrant,isSingleDateConversionTestGrant} from './reference-general-operator-budget.mjs';
import {generalSnapshotDuplicateKey} from './reference-general-flexible-identity.mjs';
import {isTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {archivedOperatorResponse,openGeneralOperatorArchive} from './reference-general-operator-archive.mjs';
import {auditConversionRow,generalDateConversionLedger,isDateConversionDraft} from './reference-general-date-conversion-ledger.mjs';
import {conversionBinding,conversionOperationFingerprint,conversionReceiptDetails} from './reference-general-date-conversion-execution.mjs';
import {recoverDateConversionResult} from './reference-traveler-date-conversion-result.mjs';
import {conversionPeriodEnded} from './reference-general-travel-dates.mjs';

const conflict=()=>fail('GENERAL_OPERATOR_CONFLICT');
const missing=()=>fail('GENERAL_OPERATOR_NOT_FOUND');
const unauth=()=>fail('GENERAL_OPERATOR_APPROVAL_REQUIRED');
const scopes={test:'single_operator_test_request',live:'single_live_general_request'};
const ids=row=>({requestId:row.request_id,runId:row.run_id,mode:'operator'});
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const value=fn();db.exec('COMMIT');return value}catch(e){db.exec('ROLLBACK');throw e}
}
function changed(result){if(result.changes!==1)throw conflict()}
function ownedRow(db,owner,id){
 if(!uuid(id))throw missing();
 const row=db.prepare('SELECT * FROM general_operator_requests WHERE owner_id=? AND request_id=?').get(owner,id);
 if(!row)throw missing();
 return row;
}
function checkedRowSnapshot(row){
 if(row.snapshot===null)return null;
 const snapshot=storedJson(row.snapshot,row.snapshot_hash);
 if(isDateConversionDraft(snapshot))throw fail('REFERENCE_CONVERSION_SESSION_RESERVED');
 return checkedSnapshot(snapshot,ids(row)).snapshot;
}
function receiptOf(row,snapshot,scope){
 if(row.receipt===null)return null;
 const receipt=storedJson(row.receipt,row.receipt_hash);
 if(!snapshot||receipt.mode!=='operator'||receipt.scope!==scope||receipt.receiptId!==row.receipt_id||
  receipt.grantId!==row.grant_id||receipt.issuedAt!==row.claimed_at||receipt.issuedAt<row.created_at||receipt.binding.requestFingerprint!==row.request_fingerprint||
  receipt.estimate.reservedMicros!==row.reserved_micros||!matchesBinding(receipt.binding,binding(row,snapshot)))throw conflict();
 return receipt;
}
function archivedOutcome(row,receipt,archive,scope){
 if(!receipt||row.result!==null)return null;
 const copy=archive.read(receipt),response=archivedOperatorResponse(copy);
 if(!copy)return null;
 const diagnostic={outcome:'archive_recovered',providerRequestId:copy.providerRequestId,httpStatus:copy.httpStatus,billingReviewRequired:true};
 return {result:response===null?null:{origin:scope===scopes.live?'provider':'operator_test',response},diagnostic,receivedAt:copy.receivedAt};
}
function recovered(row,scope,archive){
 const snapshot=checkedRowSnapshot(row),receipt=receiptOf(row,snapshot,scope);
 const recoveredCopy=archivedOutcome(row,receipt,archive,scope);
 const result=row.result===null?recoveredCopy?.result??null:storedJson(row.result,row.result_hash);
 const diagnostic=row.diagnostic===null?null:storedJson(row.diagnostic,row.diagnostic_hash);
 let status='session_open';
 if(snapshot)status='preview_locked';
 if(row.claim_id!==null)status='unknown_outcome';
 if(result!==null)status='completed';
 if(result!==null&&result.origin!==(scope===scopes.live?'provider':'operator_test'))throw conflict();
 // The archive proves the response bytes, not why processing failed. Keep
 // any persisted transport-stage/usage association when recovering it.
 const diagnosis=recoveredCopy?{...diagnostic,...recoveredCopy.diagnostic,
  ...(diagnostic?{recordedOutcome:diagnostic.outcome}:{})}:diagnostic;
 return {...ids(row),status,snapshot,receipt,result,diagnostic:diagnosis,
  timing:{createdAt:row.created_at,claimedAt:row.claimed_at,completedAt:row.completed_at??(result===null?null:recoveredCopy?.receivedAt??null)}};
}
// For the private, read-only owner audit. Check the wire copy even when
// SQLite already has a result; a parsed row is not the original bytes.
export function auditGeneralOperatorRecord(row,scope,archive){
 const snapshot=row.snapshot===null?null:storedJson(row.snapshot,row.snapshot_hash);
 const state=isDateConversionDraft(snapshot)?auditConversionRow(row,scope,archive):recovered(row,scope,archive);
 const copy=state.receipt?archive.read(state.receipt):null;
 const response=archivedOperatorResponse(copy);
 if(state.result&&copy&&(!response||jsonHash(response)!==jsonHash(state.result.response)))throw conflict();
 return {state,original:copy?{sha256:copy.bodySha256,byteCount:copy.bytes.length,httpStatus:copy.httpStatus,
  providerRequestId:copy.providerRequestId,receivedAt:copy.receivedAt,response}:null};
}
function registerGrant(db,grant){
 if(!grant)return;
 const fingerprint=jsonHash(grant);
 atomic(db,()=>{
  db.prepare('INSERT OR IGNORE INTO general_operator_grants(grant_id,owner_id,fingerprint) VALUES(?,?,?)').run(grant.grantId,grant.ownerId,fingerprint);
  const saved=db.prepare('SELECT owner_id,fingerprint FROM general_operator_grants WHERE grant_id=?').get(grant.grantId);
  if(saved.owner_id!==grant.ownerId||saved.fingerprint!==fingerprint)throw unauth();
 });
}
function requireTaskAuthority(snapshot,scope,grant,validateGrant){
 if(Object.hasOwn(grant??{},'conversionLogicalFingerprint'))throw unauth();
 const native=isTravelerAnswerSnapshot(snapshot),nativeGrant=Object.hasOwn(grant??{},'taskFingerprint');
 if(!native&&nativeGrant)throw unauth();
 if(!native)return;
 if(generalSnapshotDuplicateKey(snapshot)===null)throw unauth();
 if(scope===scopes.live&&(grant?.scope!=='operator_live'||!isSingleTravelerAnswerGrant(grant)||typeof validateGrant!=='function'))throw unauth();
}
function authorize(grant,owner,snapshot,now,rates,validateGrant){
 if(!grant||grant.ownerId!==owner||grant.model!==snapshot.requestBody.model||grant.approvedAt>now||grant.expiresAt<=now)throw unauth();
 if(grant.requestFingerprints!==null&&!grant.requestFingerprints.includes(snapshot.requestFingerprint))throw unauth();
 validateGrant?.();
 const estimate=generalOperatorEstimate(snapshot.requestBody,rates,grant.inputTokenAllowance);
 if(!estimate||estimate.reservedMicros>grant.perRequestMicros)throw fail('GENERAL_OPERATOR_BUDGET_EXCEEDED');
 return estimate;
}
// A batch is sequential: a pending, unknown, failed or over-budget prior
// receipt cannot authorize a new dispatch under the same grant. Reservation
// remains charged even if the complete response can be recovered from disk.
function measuredWithinReservation(row){
 if(row.result===null||row.diagnostic===null)return false;
 const diagnostic=storedJson(row.diagnostic,row.diagnostic_hash),cost=diagnostic.reportedUsage?.estimatedUsd;
 return typeof cost==='number'&&Number.isFinite(cost)&&cost>=0&&cost<=row.reserved_micros/1000000&&
  diagnostic.budgetOverrun===false&&diagnostic.billingReviewRequired!==true&&!diagnostic.errorCode;
}
function checkBudget(db,grant,estimate){
 const rows=db.prepare('SELECT result,diagnostic,diagnostic_hash,reserved_micros FROM general_operator_requests WHERE grant_id=?').all(grant.grantId);
 const micros=rows.reduce((sum,row)=>sum+row.reserved_micros,0);
 if(rows.some(row=>!measuredWithinReservation(row))||rows.length>=grant.maxRequests||micros>grant.totalMicros-estimate.reservedMicros)throw fail('GENERAL_OPERATOR_BUDGET_EXCEEDED');
}
function claimNew(db,row,snapshot,{grant,estimate,at,scope,conversion}){
 checkBudget(db,grant,estimate);
 const receiptId=randomUUID(),claimToken=randomUUID();
 const receipt={mode:'operator',scope,receiptId,grantId:grant.grantId,binding:conversion?conversionBinding(row,snapshot):binding(row,snapshot),issuedAt:at,estimate,timeoutMs:grant.timeoutMs,
  ...(conversion?{conversion:conversionReceiptDetails(snapshot,conversion)}:{})};
 const reservationKey=conversion?conversionOperationFingerprint(snapshot):snapshot.requestFingerprint;
 const bytes=JSON.stringify(receipt);
 changed(db.prepare(`UPDATE general_operator_requests SET grant_id=?,request_fingerprint=?,reserved_micros=?,
  receipt=?,receipt_hash=?,receipt_id=?,claim_id=?,claimed_at=? WHERE request_id=? AND owner_id=? AND receipt IS NULL AND claim_id IS NULL
  AND duplicate_request_id IS NULL`).run(grant.grantId,reservationKey,estimate.reservedMicros,
  bytes,hashText(bytes),receiptId,claimToken,at,row.request_id,row.owner_id));
 return claimToken;
}
function priorGeneralRequest(db,owner,snapshot){
 const key=generalSnapshotDuplicateKey(snapshot);
 if(key===null)return null;
 const candidates=db.prepare(`SELECT * FROM general_operator_requests WHERE owner_id=? AND request_fingerprint IS NOT NULL
  AND CASE WHEN json_valid(snapshot) THEN coalesce(json_extract(snapshot,'$.status'),'')<>'date_conversion_request_prepared'
  AND coalesce(json_extract(snapshot,'$.taskIdentity.strategy'),'')<>'traveler_answer_date_conversion' ELSE 1 END ORDER BY claimed_at,request_id`).all(owner);
 return candidates.find(candidate=>generalSnapshotDuplicateKey(checkedRowSnapshot(candidate))===key)??null;
}
function resolveDuplicate(db,row,scope,archive){
 if(row.duplicate_request_id!==null)return recovered(ownedRow(db,row.owner_id,row.duplicate_request_id),scope,archive);
 const snapshot=checkedRowSnapshot(row);
 const prior=db.prepare('SELECT * FROM general_operator_requests WHERE owner_id=? AND request_fingerprint=?').get(row.owner_id,snapshot.requestFingerprint)??priorGeneralRequest(db,row.owner_id,snapshot);
 if(!prior)return null;
 checkedRowSnapshot(prior);
 changed(db.prepare('UPDATE general_operator_requests SET duplicate_request_id=? WHERE owner_id=? AND request_id=? AND receipt IS NULL AND duplicate_request_id IS NULL').run(prior.request_id,row.owner_id,row.request_id));
 return recovered(prior,scope,archive);
}
function access(db,owner,{scope,grant,rates,clock,validateGrant,archive,directory}){
 const get=id=>ownedRow(db,owner,id),conversions=generalDateConversionLedger(db,owner,{directory,scope,archive});
 const recover=id=>{
  const row=get(id);
  if(row.duplicate_request_id!==null)checkedRowSnapshot(row);
  return recovered(row.duplicate_request_id===null?row:get(row.duplicate_request_id),scope,archive);
 };
 const trips=generalOperatorTripAccess(db,owner,recover,directory,scope);
 function createSession(){
  const requestId=randomUUID(),runId=randomUUID(),at=clock();
  db.prepare('INSERT INTO general_operator_requests(owner_id,request_id,run_id,created_at) VALUES(?,?,?,?)').run(owner,requestId,runId,at);
  return recover(requestId);
 }
 function lockSnapshot(snapshot){
  return atomic(db,()=>{
   const row=get(snapshot.requestId),checked=checkedSnapshot(snapshot,ids(row));
   if(checked.snapshot.status!=='preview')throw conflict();
   if(row.snapshot!==null){
    if(row.snapshot_hash!==checked.fingerprint)throw conflict();
    return recover(row.request_id);
   }
   changed(db.prepare('UPDATE general_operator_requests SET snapshot=?,snapshot_hash=? WHERE request_id=? AND owner_id=? AND snapshot IS NULL').run(checked.bytes,checked.fingerprint,row.request_id,owner));
   return recover(row.request_id);
  });
 }
 function claim(requestId,expected){
  return atomic(db,()=>{
   const row=get(requestId),snapshot=checkedRowSnapshot(row);
   if(snapshot?.status!=='preview'||!matchesBinding(expected,binding(row,snapshot)))throw conflict();
   if(row.claim_id!==null)return {state:recover(requestId),claimed:false};
   const duplicate=resolveDuplicate(db,row,scope,archive);
   if(duplicate)return {state:duplicate,claimed:false};
   // Recovery precedes authority: a past receipt may never be resubmitted.
   // Only a new native claim needs its separately scoped exact approval.
   requireTaskAuthority(snapshot,scope,grant,validateGrant);
   const at=clock(),estimate=authorize(grant,owner,snapshot,at,rates,validateGrant);
   const claimToken=claimNew(db,row,snapshot,{grant,estimate,at,scope}),state=recover(requestId);
   // Retain the checked receipt privately before the claim commits. The
   // callback is returned only after COMMIT, and can archive even if the
   // entire database becomes unreadable during the provider call.
   return claimedState(state,claimToken);
  });
 }
 function claimedState(state,claimToken){
  const receipt=structuredClone(state.receipt);
  const preserve=(bytes,metadata)=>archive.write(receipt,bytes,{httpStatus:metadata?.httpStatus??null,
   providerRequestId:metadata?.providerRequestId??null,receivedAt:clock()});
  return {state,claimed:true,claimToken,preserve};
 }
 function claimDateConversion(id,expected){
  return atomic(db,()=>{
   const state=conversions.recover(id),draft=state.snapshot;
   if(expected!==draft.snapshotFingerprint)throw fail('REFERENCE_CONVERSION_STALE');
   // Alias/restart recovery comes before any authority or source re-read.
   if(state.receipt!==null)return {state,claimed:false};
   if(scope!==scopes.test||!isSingleDateConversionTestGrant(grant)||
    grant.taskFingerprint!==draft.taskIdentity.fingerprint||grant.conversionLogicalFingerprint!==draft.logicalFingerprint)throw unauth();
   const at=clock(),estimate=authorize(grant,owner,draft,at,rates,validateGrant);
   const conversion=trips.dateConversionSource(draft);
   if(conversionPeriodEnded(conversion.context,at))throw fail('REFERENCE_CONVERSION_PERIOD_ENDED');
   const claimToken=claimNew(db,get(state.requestId),draft,{grant,estimate,at,scope,conversion});
   return claimedState(conversions.recover(state.requestId),claimToken);
  });
 }
 function requireClaim(id,token){
  const row=get(id);
  if(!uuid(token)||row.claim_id!==token)throw conflict();
  return row;
 }
 function diagnostic(id,token,value){
  return atomic(db,()=>{
   const row=requireClaim(id,token),bytes=JSON.stringify(value);
   changed(db.prepare('UPDATE general_operator_requests SET diagnostic=?,diagnostic_hash=? WHERE owner_id=? AND request_id=? AND claim_id=?').run(bytes,hashText(bytes),owner,row.request_id,token));
  });
 }
 function completeClaim(id,token,response,receipt,recoverState){
  const original=archivedOperatorResponse(archive.read(receipt));
  if(original===null||jsonHash(original)!==jsonHash(response))throw conflict();
  return atomic(db,()=>{
   const row=requireClaim(id,token);
   const result={origin:scope===scopes.live?'provider':'operator_test',response},bytes=JSON.stringify(result),hash=hashText(bytes);
   if(row.result!==null){
    if(row.result_hash!==hash)throw conflict();
    return recoverState(id);
   }
   const at=clock();
   changed(db.prepare('UPDATE general_operator_requests SET result=?,result_hash=?,completed_at=? WHERE owner_id=? AND request_id=? AND claim_id=? AND result IS NULL').run(bytes,hash,at,owner,id,token));
   return recoverState(id);
  });
 }
 function complete(id,token,response){
  const claimed=requireClaim(id,token),receipt=receiptOf(claimed,checkedRowSnapshot(claimed),scope);
  return completeClaim(id,token,response,receipt,recover);
 }
 function completeDateConversion(id,token,response){
  requireClaim(id,token);
  const state=conversions.recover(id);
  if(!state.receipt||state.requestId!==id)throw conflict();
  return completeClaim(id,token,response,state.receipt,conversions.recover);
 }
 return Object.freeze({createSession,lockSnapshot,claim,complete,diagnostic,recover,claimDateConversion,completeDateConversion,
  recoverDateConversion:id=>conversions.recover(id),dateConversionResult:id=>recoverDateConversionResult(directory,conversions.recover(id)),answerResult:id=>operatorTravelerAnswer(directory,recover(id)),trips});
}
export function openGeneralOperatorLedger(directory,{testOnly,liveEnabled,reopen=false,grant,rates,validateGrant,clock=Date.now}){
 if(liveEnabled&&!reopen&&Object.hasOwn(grant??{},'taskFingerprint'))throw unauth();
 const db=openGeneralOperatorDatabase(directory,{testOnly,liveEnabled,reopen});
 try{
  registerGrant(db,grant);
  const scope=testOnly?scopes.test:scopes.live,archive=openGeneralOperatorArchive(directory);
  return Object.freeze({forOwner(owner){
   if(typeof owner!=='string'||!owner.trim())throw unauth();
   return access(db,owner,{scope,grant,rates,clock,validateGrant,archive,directory});
  },close:()=>db.close()});
 }catch(e){db.close();throw e}
}

