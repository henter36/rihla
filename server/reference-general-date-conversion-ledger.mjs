// Private date conversion reservation in the existing request ledger.
// No live claim, provider call or mutation of the original trip.
// A canonical snapshot and its aliases use the same immutable row columns
// as the ordinary operator; ordinary snapshot validation cannot read them.
import {isDeepStrictEqual} from 'node:util';
import {fail,hashText,jsonHash,storedJson,uuid} from './reference-general-rehearsal-record.mjs';
import {openGeneralOperatorArchive} from './reference-general-operator-archive.mjs';
import {conversionExecutionState} from './reference-general-date-conversion-execution.mjs';

const invalid=()=>fail('REFERENCE_CONVERSION_LEDGER_INVALID');
const unavailable=()=>fail('REFERENCE_CONVERSION_TARGET_UNAVAILABLE');
const stale=()=>fail('REFERENCE_CONVERSION_STALE');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const isDateConversionDraft=value=>value?.status==='date_conversion_request_prepared'||
 value?.taskIdentity?.strategy==='traveler_answer_date_conversion';

function noClaim(row){
 return ['receipt','claim_id','grant_id','request_fingerprint','reserved_micros','result','diagnostic'].every(key=>row[key]===null);
}
function checkedDraft(owner,row,draft){
 const {snapshotFingerprint,...snapshot}=draft;
 const {source,target,taskIdentity,requestBody,selection}=snapshot;
 if(snapshot.status!=='date_conversion_request_prepared'||snapshot.version!==1||
  taskIdentity?.strategy!=='traveler_answer_date_conversion'||taskIdentity.task!=='plan_trip'||taskIdentity.version!==1||
  !uuid(source?.tripId)||!Number.isSafeInteger(source.baseRevision)||!uuid(source.requestId)||!uuid(source.receiptId)||
  !digest(snapshot.logicalFingerprint)||!digest(snapshot.candidateFingerprint)||!digest(snapshotFingerprint)||!selection?.chosen||
  !requestBody||typeof requestBody.instructions!=='string'||!requestBody.text?.format||
  target?.requestId!==row.request_id||target.runId!==row.run_id||target.createdAt!==row.created_at||
  (row.receipt===null||row.duplicate_request_id!==null)&&!noClaim(row)||snapshot.bookingExecuted!==false||snapshot.dispatchApproved!==false||snapshot.networkExecuted!==false||
  snapshotFingerprint!==jsonHash({owner,snapshot})||snapshot.requestFingerprint!==jsonHash(requestBody))throw invalid();
 const {task,strategy,version,fingerprint}=taskIdentity;
 if(fingerprint!==jsonHash({task,strategy,version,instructions:requestBody.instructions,format:requestBody.text.format}))throw invalid();
 return draft;
}
function conversionFromRow(owner,row){
 if(row.snapshot===null)return null;
 const value=storedJson(row.snapshot,row.snapshot_hash);
 return isDateConversionDraft(value)?checkedDraft(owner,row,value):null;
}
function sameConversion(a,b){
 return a.logicalFingerprint===b.logicalFingerprint&&isDeepStrictEqual(a.source,b.source)&&
  isDeepStrictEqual(a.selection.chosen,b.selection.chosen);
}
export function auditConversionRow(row,scope,archive){
 const draft=conversionFromRow(row.owner_id,row);
 if(!draft||row.duplicate_request_id!==null)throw invalid();
 return conversionExecutionState(row,draft,{scope,archive});
}
function expectedMatches(draft,command,candidateFingerprint,snapshotFingerprint){
 return draft.source.tripId===command.tripId&&draft.source.baseRevision===command.baseRevision&&
  draft.target.requestId===command.requestId&&draft.selection.chosen.startDate===command.startDate&&
  draft.selection.chosen.endDate===command.endDate&&draft.candidateFingerprint===candidateFingerprint&&
  draft.snapshotFingerprint===snapshotFingerprint;
}

// Every method runs inside the caller's SQLite transaction. In particular
// lookup-and-lock uses BEGIN IMMEDIATE together with the verified trip read.
export function generalDateConversionLedger(db,owner,{directory,scope,archive=openGeneralOperatorArchive(directory)}){
 const lookup=db.prepare('SELECT * FROM general_operator_requests WHERE owner_id=? AND request_id=?');
 const candidates=db.prepare(`SELECT * FROM general_operator_requests WHERE owner_id=? AND snapshot IS NOT NULL AND duplicate_request_id IS NULL
  AND CASE WHEN json_valid(snapshot) THEN json_extract(snapshot,'$.status')='date_conversion_request_prepared'
  OR json_extract(snapshot,'$.taskIdentity.strategy')='traveler_answer_date_conversion' ELSE 1 END`);
 const reserve=db.prepare(`UPDATE general_operator_requests SET snapshot=?,snapshot_hash=?,duplicate_request_id=?
  WHERE owner_id=? AND request_id=? AND snapshot IS NULL AND receipt IS NULL AND duplicate_request_id IS NULL`);
 function get(id){
  if(!uuid(id))throw fail('GENERAL_OPERATOR_NOT_FOUND');
  const row=lookup.get(owner,id);
  if(!row)throw fail('GENERAL_OPERATOR_NOT_FOUND');
  return row;
 }
 function canonical(row,draft){
  if(row.duplicate_request_id===null)return {row,draft};
  const prior=get(row.duplicate_request_id),root=conversionFromRow(owner,prior);
  if(!root||prior.duplicate_request_id!==null||!sameConversion(draft,root))throw invalid();
  return {row:prior,draft:root};
 }
 function recover(id){
  const row=get(id),draft=conversionFromRow(owner,row);
  if(!draft)throw fail('REFERENCE_CONVERSION_NOT_LOCKED');
  const root=canonical(row,draft);
  return conversionExecutionState(root.row,root.draft,{scope,archive});
 }
 function replay(command,candidateFingerprint,snapshotFingerprint){
  const row=get(command.requestId),draft=conversionFromRow(owner,row);
  if(!draft){
   if(row.snapshot!==null||row.duplicate_request_id!==null||!noClaim(row))throw unavailable();
   return null;
  }
  if(!expectedMatches(draft,command,candidateFingerprint,snapshotFingerprint))throw stale();
  const root=canonical(row,draft);
  return conversionExecutionState(root.row,root.draft,{scope,archive});
 }
 function prior(draft){
  let found=null;
  // Never infer identity from a matching provider body: two different source
  // trips can legitimately have identical wire bytes. Inspect the durable
  // conversion snapshots, with their owner/row/integrity checks.
  for(const row of candidates.all(owner)){
   const candidate=conversionFromRow(owner,row);
   if(candidate?.logicalFingerprint!==draft.logicalFingerprint)continue;
   if(found||!sameConversion(draft,candidate))throw invalid();
   found=candidate;
  }
  return found;
 }
 function lock(draft,expectedFingerprint){
  const row=get(draft.target.requestId);
  if(row.snapshot!==null||row.duplicate_request_id!==null||!noClaim(row))throw unavailable();
  if(draft.snapshotFingerprint!==expectedFingerprint)throw stale();
  checkedDraft(owner,row,draft);
  const existing=prior(draft),bytes=JSON.stringify(draft);
  if(reserve.run(bytes,hashText(bytes),existing?.target.requestId??null,owner,row.request_id).changes!==1)throw unavailable();
  return recover(row.request_id);
 }
 return Object.freeze({recover,replay,lock});
}
