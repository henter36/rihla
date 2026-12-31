// The conversion ledger uses the same claim, receipt, usage and raw archive
// columns as the ordinary operator. Only a synthetic receipt is supported.
import {isDeepStrictEqual} from 'node:util';
import {fail,jsonHash,matchesBinding,storedJson,uuid} from './reference-general-rehearsal-record.mjs';
import {archivedOperatorResponse} from './reference-general-operator-archive.mjs';
import {inputFingerprint} from './reference-general-input-canonical.mjs';

const invalid=()=>fail('REFERENCE_CONVERSION_LEDGER_INVALID');
export const conversionOperationFingerprint=draft=>jsonHash({kind:'date_conversion',logicalFingerprint:draft.logicalFingerprint,requestFingerprint:draft.requestFingerprint});
export function conversionBinding(row,draft){
 return {requestId:row.request_id,runId:row.run_id,requestFingerprint:draft.requestFingerprint,snapshotFingerprint:row.snapshot_hash,
  logicalFingerprint:draft.logicalFingerprint,operationFingerprint:conversionOperationFingerprint(draft)};
}
export function conversionReceiptDetails(draft,source){
 return {source:draft.source,input:source.input,context:source.context,inputFingerprint:inputFingerprint(source.input),contextFingerprint:jsonHash(source.context)};
}
function validContext(details,draft){
 if(!details?.input||!details.context||details.input.requestId!==draft.target.requestId||
  !isDeepStrictEqual(details.source,draft.source)||details.inputFingerprint!==inputFingerprint(details.input)||
  details.contextFingerprint!==jsonHash(details.context))return false;
 return ['startDate','endDate'].every(key=>details.input[key]===draft.selection.chosen[key]&&details.context[key]===draft.selection.chosen[key]);
}
function receiptOf(row,draft,scope){
 const receipt=storedJson(row.receipt,row.receipt_hash);
 if(scope!=='single_operator_test_request'||receipt.mode!=='operator'||receipt.scope!==scope||
  receipt.receiptId!==row.receipt_id||!uuid(row.claim_id)||receipt.grantId!==row.grant_id||
  receipt.issuedAt!==row.claimed_at||receipt.issuedAt<row.created_at||
  row.request_fingerprint!==conversionOperationFingerprint(draft)||receipt.estimate.reservedMicros!==row.reserved_micros||
  !matchesBinding(receipt.binding,conversionBinding(row,draft))||!validContext(receipt.conversion,draft))throw invalid();
 return receipt;
}
function archivedOutcome(row,receipt,archive){
 if(row.result!==null)return null;
 const copy=archive.read(receipt),response=archivedOperatorResponse(copy);
 if(!copy)return null;
 return {result:response===null?null:{origin:'operator_test',response},
  diagnostic:{outcome:'archive_recovered',providerRequestId:copy.providerRequestId,httpStatus:copy.httpStatus,billingReviewRequired:true},receivedAt:copy.receivedAt};
}
export function conversionExecutionState(row,draft,{scope,archive}){
 const base={status:'date_conversion_locked',requestId:draft.target.requestId,runId:draft.target.runId,
  snapshot:draft,receipt:null,bookingExecuted:false,dispatchApproved:false,networkExecuted:false};
 if(row.receipt===null)return base;
 const receipt=receiptOf(row,draft,scope),copy=archivedOutcome(row,receipt,archive);
 const result=row.result===null?copy?.result??null:storedJson(row.result,row.result_hash);
 if(result!==null&&result.origin!=='operator_test')throw invalid();
 const saved=row.diagnostic===null?null:storedJson(row.diagnostic,row.diagnostic_hash);
 const diagnostic=copy?{...saved,...copy.diagnostic,...(saved?{recordedOutcome:saved.outcome}:{})}:saved;
 return {...base,status:result===null?'date_conversion_unknown_outcome':'date_conversion_completed',receipt,result,diagnostic,
  timing:{createdAt:row.created_at,claimedAt:row.claimed_at,completedAt:row.completed_at??(result===null?null:copy?.receivedAt??null)}};
}
