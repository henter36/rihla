// #603: durable state for a free rehearsal ONLY. No provider, request
// executor, production approval, HTTP registration or automatic retry.
// Owner identity must come from the trusted caller's authenticated context.
import {generalRehearsalTripAccess} from './reference-general-trip-store.mjs';
import {randomUUID} from 'node:crypto';
import {openGeneralRehearsalDatabase} from './reference-general-rehearsal-db.mjs';
import {binding,checkedSnapshot,fail,hashText,matchesBinding,storedJson,uuid} from './reference-general-rehearsal-record.mjs';

const conflict=()=>fail('REHEARSAL_LEDGER_CONFLICT');
const missing=()=>fail('REHEARSAL_SESSION_NOT_FOUND');
function transaction(db,operation){
 db.exec('BEGIN IMMEDIATE');
 try{const value=operation();db.exec('COMMIT');return value}
 catch(error){db.exec('ROLLBACK');throw error}
}
const ids=row=>({mode:'rehearsal',requestId:row.request_id,runId:row.run_id});
function readSnapshot(row){
 if(row.snapshot===null)return null;
 const snapshot=storedJson(row.snapshot,row.snapshot_hash);
 return checkedSnapshot(snapshot,ids(row)).snapshot;
}
function validTime(at,earliest){return Number.isSafeInteger(at)&&at>=earliest}
function readReceipt(row,snapshot){
 if(row.receipt===null)return null;
 const receipt=storedJson(row.receipt,row.receipt_hash);
 if(snapshot?.status!=='preview'||receipt.mode!=='rehearsal'||receipt.scope!=='single_offline_rehearsal'||receipt.dispatchApproved!==false||
  receipt.receiptId!==row.receipt_id||!validTime(receipt.issuedAt,row.created_at)||!matchesBinding(receipt.binding,binding(row,snapshot)))throw conflict();
 return receipt;
}
function state(row,snapshot,receipt){
 if(row.result!==null)return 'completed';
 if(row.claim_id!==null)return 'unknown_outcome';
 if(receipt!==null)return 'rehearsal_receipted';
 if(snapshot!==null)return snapshot.status==='needs_contract'?'needs_contract':'preview_locked';
 return 'session_open';
}
function recovered(row){
 const snapshot=readSnapshot(row),receipt=readReceipt(row,snapshot);
 return {...ids(row),status:state(row,snapshot,receipt),snapshot,receipt,
  result:row.result===null?null:storedJson(row.result,row.result_hash),
  timing:{createdAt:row.created_at,claimedAt:row.claimed_at,completedAt:row.completed_at},dispatchApproved:false,networkExecuted:false};
}
function ownedRow(db,owner,requestId){
 if(!uuid(requestId))throw missing();
 const row=db.prepare('SELECT * FROM general_rehearsals WHERE owner_id=? AND request_id=?').get(owner,requestId);
 if(!row)throw missing();
 return row;
}
function requireChange(result){
 if(result.changes!==1)throw conflict();
}
function sameReceipt(row,receiptId){
 if(!uuid(receiptId)||row.receipt_id!==receiptId)throw conflict();
}
function access(db,owner,clock){
 const get=requestId=>ownedRow(db,owner,requestId);
 const recover=requestId=>recovered(get(requestId));
 function createSession(){
  const requestId=randomUUID(),runId=randomUUID(),at=clock();
  if(!validTime(at,0)||requestId===runId)throw conflict();
  db.prepare('INSERT INTO general_rehearsals(owner_id,request_id,run_id,created_at) VALUES(?,?,?,?)').run(owner,requestId,runId,at);
  return recover(requestId);
 }
 function lockSnapshot(snapshot){
  return transaction(db,()=>{
   const row=get(snapshot?.requestId),checked=checkedSnapshot(snapshot,ids(row));
   if(checked.snapshot.status!=='preview')throw conflict();
   if(row.snapshot!==null){
    if(row.snapshot_hash===checked.fingerprint)return recovered(row);
    // An older unreceipted needs_contract snapshot is not an immutable grant.
    if(readSnapshot(row).status!=='needs_contract'||row.receipt!==null||row.claim_id!==null)throw conflict();
   }
   requireChange(db.prepare('UPDATE general_rehearsals SET snapshot=?,snapshot_hash=? WHERE owner_id=? AND request_id=? AND receipt IS NULL AND claim_id IS NULL').run(checked.bytes,checked.fingerprint,owner,row.request_id));
   return recover(row.request_id);
  });
 }
 function receipt(requestId,expected){
  return transaction(db,()=>{
   const row=get(requestId),snapshot=readSnapshot(row);
   if(snapshot?.status!=='preview'||!matchesBinding(expected,binding(row,snapshot)))throw conflict();
   if(row.receipt!==null)return recovered(row);
   const receiptId=randomUUID(),value={mode:'rehearsal',scope:'single_offline_rehearsal',receiptId,
    binding:binding(row,snapshot),issuedAt:clock(),dispatchApproved:false};
   if(!validTime(value.issuedAt,row.created_at))throw conflict();
   const bytes=JSON.stringify(value);
   requireChange(db.prepare('UPDATE general_rehearsals SET receipt=?,receipt_hash=?,receipt_id=? WHERE owner_id=? AND request_id=? AND receipt IS NULL').run(bytes,hashText(bytes),receiptId,owner,requestId));
   return recover(requestId);
  });
 }
 function claim(requestId,receiptId){
  return transaction(db,()=>{
   const row=get(requestId),current=recovered(row);
   sameReceipt(row,receiptId);
   if(row.claim_id!==null)return {...current,claimed:false};
   const claimToken=randomUUID(),at=clock();
   if(!validTime(at,current.receipt.issuedAt))throw conflict();
   requireChange(db.prepare('UPDATE general_rehearsals SET claim_id=?,claimed_at=? WHERE owner_id=? AND request_id=? AND receipt_id=? AND claim_id IS NULL').run(claimToken,at,owner,requestId,receiptId));
   // Only the original claimant receives this opaque token. GET/repeats never
   // return it or gain any capability to submit a provider request.
   return {...recover(requestId),status:'claimed',claimed:true,claimToken};
  });
 }
 function complete(requestId,receiptId,claimToken,result){
  return transaction(db,()=>{
   const row=get(requestId);
   sameReceipt(row,receiptId);
   if(!uuid(claimToken)||row.claim_id!==claimToken)throw conflict();
   const value={origin:'injected_rehearsal',response:result};
   if(result===undefined)throw conflict();
   const bytes=JSON.stringify(value),fingerprint=hashText(bytes);
   if(row.result!==null){
    if(row.result_hash!==fingerprint)throw conflict();
    return recovered(row);
   }
   // Validate the original immutable context before committing the raw
   // synthetic response exactly as supplied, not a regenerated substitute.
   recovered(row);
   const at=clock();
   if(!validTime(at,row.claimed_at))throw conflict();
   requireChange(db.prepare('UPDATE general_rehearsals SET result=?,result_hash=?,completed_at=? WHERE owner_id=? AND request_id=? AND claim_id=? AND result IS NULL').run(bytes,fingerprint,at,owner,requestId,claimToken));
   return recover(requestId);
  });
 }
 return Object.freeze({createSession,lockSnapshot,receipt,claim,complete,recover,trips:generalRehearsalTripAccess(db,owner,recover)});
}
export function openGeneralCalibrationRehearsalLedger(directory,{testOnly=false,reopen=false,clock=Date.now}={}){
 const db=openGeneralRehearsalDatabase(directory,{testOnly,reopen});
 return Object.freeze({
  forOwner(owner){
   if(typeof owner!=='string'||!owner.trim())throw fail('REHEARSAL_OWNER_REQUIRED');
   return access(db,owner,clock);
  },
  close:()=>db.close()
 });
}
