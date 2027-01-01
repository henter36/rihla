// Private loopback adapter. Only the synthetic launcher provides dateConversion.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import comparison from '../ui/date-comparison.cjs';

function check(ok){
 if(!ok)throw Object.assign(new Error('Conversion mismatch'),{status:409});
}
function exact(value,keys){
 check(value&&equal(new Set(Object.keys(value)),new Set(keys)));
}
export function savedForSession(host,id,revision){
 const saved=host.readSaved?host.readSaved(id,revision):host.dates.readSavedForSource(host.id,id,revision);
 const {trip,currentRequestId,dateContext}=saved;
 check(saved.sourceRequestId===host.id&&trip.id===id&&trip.requestId===currentRequestId&&dateContext.requestId===currentRequestId);
 check(Number.isSafeInteger(trip.revision)&&(revision===undefined||trip.revision===revision));
 return saved;
}
function safety(state){
 check(state.networkExecuted===false&&state.dispatchApproved===false&&state.bookingExecuted===false);
}
function verifyState(attempt,state){
 safety(state);
 check(state.source.tripId===attempt.trip.id&&state.source.requestId===attempt.trip.requestId&&
  state.source.baseRevision===attempt.trip.revision&&state.requestId);
 if(attempt.canonical)check(attempt.canonical===state.requestId);
 attempt.canonical=state.requestId;
 return state;
}
function approvalCommand(attempt){
 return {tripId:attempt.trip.id,baseRevision:attempt.trip.revision,requestId:attempt.canonical};
}
function savedReceipt(host,attempt,receipt){
 const {trip}=attempt;
 check(receipt.status==='date_conversion_saved'&&receipt.bookingExecuted===false&&receipt.requestId===attempt.canonical);
 check(receipt.trip.id===trip.id&&receipt.trip.revision===trip.revision+1&&receipt.previewFingerprint===attempt.seal);
 const current=savedForSession(host,trip.id,receipt.trip.revision);
 check(current.currentRequestId===attempt.canonical);
 return {status:'saved',trip:receipt.trip};
}
function review(host,attempt,state){
 const bridge=host.dates;
 const preview=bridge.previewApproval(approvalCommand(attempt));
 if(preview.status==='date_conversion_saved')return savedReceipt(host,attempt,preview);
 const result=state.comparison;
 check(preview.status==='date_conversion_approval_preview'&&preview.requestId===state.requestId);
 check(equal(preview.proposed,result.proposed)&&equal(preview.review,result.review));
 const summary=comparison.dateComparison(result,attempt.trip,state.requestId);
 check(summary.status==='comparison');
 const allowed=preview.canApprove===true&&preview.blockers.length===0&&!!preview.previewFingerprint;
 attempt.seal=allowed?preview.previewFingerprint:null;
 return {status:'compared',summary,allowed};
}
async function runOnce(bridge,attempt,state){
 try{
  return await bridge.run({requestId:state.requestId,snapshotFingerprint:state.snapshotFingerprint});
 }catch(error){
  if(error?.code!=='REFERENCE_CONVERSION_PERIOD_ENDED')throw error;
  attempt.ended=true;
  return null;
 }
}
export function conversionWeb(host){
 const bridge=host.dates;
 let current;
 function prepare(body){
  exact(body,['tripId','baseRevision','startDate','endDate']);
  const {trip,currentRequestId,dateContext}=savedForSession(host,body.tripId,body.baseRevision);
  check(currentRequestId===host.id&&(!dateContext.startDate||!dateContext.endDate));
  const draft=bridge.prepare(body);
  safety(draft);
  const {command,candidateFingerprint,snapshotFingerprint}=draft;
  current={trip,token:randomUUID(),binding:{command,candidateFingerprint,snapshotFingerprint}};
  return {token:current.token};
 }
 function attemptFor(token){
  check(current&&current.token===token&&current.trip.requestId===host.id);
  return current;
 }
 function recover(token){
  const attempt=attemptFor(token);
  const state=verifyState(attempt,bridge.recover(attempt.canonical??attempt.binding.command.requestId));
  if(state.receipt)return review(host,attempt,state);
  if(attempt.ended)return {status:'period_ended'};
  return {status:attempt.running?'running':'locked'};
 }
 async function post(action,body){
  if(action==='prepare')return prepare(body);
  exact(body,['token']);
  const attempt=attemptFor(body.token);
  if(action==='lock'){
   verifyState(attempt,bridge.lock(attempt.binding));
   return recover(body.token);
  }
  check(attempt.canonical);
  if(action==='approve'){
   check(attempt.seal);
   const receipt=bridge.approve({command:approvalCommand(attempt),previewFingerprint:attempt.seal});
   return savedReceipt(host,attempt,receipt);
  }
  check(action==='run');
  const state=verifyState(attempt,bridge.recover(attempt.canonical));
  if(state.receipt)return review(host,attempt,state);
  savedForSession(host,attempt.trip.id,attempt.trip.revision);
  attempt.running??=runOnce(bridge,attempt,state);
  const result=await attempt.running;
  if(attempt.ended)return {status:'period_ended'};
  return review(host,attempt,verifyState(attempt,result));
 }
 return {post,recover};
}
