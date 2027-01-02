// Actual private owned_trips persistence, bound to the same ledger receipt
// and write-ahead archive as the general operator. No replay-only database.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {ownedTripRecordReader} from './owned-trip-record-reader.mjs';
import {refreshBookingAssociations} from './booking-inbox.mjs';
import {isTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {recoverTravelerAnswer} from './reference-traveler-answer-archive.mjs';
import {isTravelerAnswerTrip,readTravelerAnswerTripRecord} from './reference-traveler-trip-record.mjs';
import {deriveTravelerAnswerEdit,replayTravelerAnswerEdit,travelerAnswerEditChoices} from './reference-traveler-trip-edit.mjs';
import {isOptionEdit,travelerAnswerEditCommand} from './reference-traveler-option-edit.mjs';
import {isActivityEdit,travelerActivityChoices} from './reference-traveler-activity-edit.mjs';
import {fail,jsonHash,matchesBinding,uuid} from './reference-general-rehearsal-record.mjs';
import {prepareTravelerDateConversion,recheckTravelerDateConversion,travelerDateConversionCommand} from './reference-traveler-date-conversion.mjs';

import {conversionAcceptedChange,dateConversionClaimContext,prepareTravelerDateConversionRequest} from './reference-traveler-date-conversion-request.mjs';
import {generalDateConversionLedger} from './reference-general-date-conversion-ledger.mjs';
import {conversionApprovalCommand,dateConversionApproval,conversionApprovalSaved,readCommittedConversion} from './reference-traveler-date-conversion-approval.mjs';

const conflict=()=>fail('GENERAL_TRIP_CONFLICT');
const missing=()=>fail('GENERAL_TRIP_NOT_FOUND');
const reviewRequired=()=>fail('GENERAL_TRIP_REVIEW_REQUIRED');
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const value=fn();db.exec('COMMIT');return value}catch(error){db.exec('ROLLBACK');throw error}
}
export function operatorTravelerAnswer(directory,state){
 if(state?.status!=='completed'||!isTravelerAnswerSnapshot(state.snapshot)||!state.receipt)return null;
 return recoverTravelerAnswer(directory,state.receipt,state.snapshot);
}
function rootOf(directory,state){
 const root=operatorTravelerAnswer(directory,state);
 if(root?.status!=='projected')throw reviewRequired();
 return root;
}
function summary(root,context){
 return {destination:context.destination??null,startDate:root.original.period?.startDate??context.startDate??null,
  endDate:root.original.period?.endDate??context.endDate??null};
}
function previewDigest(owner,trip,prior,command){
 return jsonHash({owner,tripId:trip.id,receiptId:trip.receiptId,requestFingerprint:trip.requestFingerprint,
  archiveSha256:trip.archiveSha256,prior,command});
}
function activityDetails(input){
 const detail={kind:input.kind,activityId:input.activityId};
 if(input.kind==='replace_activity')detail.optionId=input.optionId;
 return detail;
}
function editCommand(trip,edit){
 if(isActivityEdit(edit))return {tripId:trip.id,baseRevision:edit.baseRevision,...activityDetails(edit)};
 if(isOptionEdit(edit))return {tripId:trip.id,baseRevision:edit.baseRevision,kind:edit.kind,targetId:edit.targetId,optionId:edit.optionId};
 return {tripId:trip.id,baseRevision:edit.baseRevision,activityId:edit.activityId,proposedStart:edit.proposedStart};
}
function replay(owner,record,root,context,onEdit){
 let projected=root;
 const prior=[];
 for(const edit of record.trip.edits){
  const command=editCommand(record.trip,edit);
  if(previewDigest(owner,record.trip,prior,command)!==edit.previewFingerprint)throw conflict();
  const changed=replayTravelerAnswerEdit(projected,context,command).changed;
  onEdit?.(projected.view,changed.view,command);
  projected=changed;
  prior.push(edit);
 }
 return projected;
}
function editSaved(input,revision){
 if(isActivityEdit(input))return {status:'activity_edit_saved',trip:{id:input.tripId,revision},...activityDetails(input),bookingExecuted:false};
 const details=isOptionEdit(input)?{kind:input.kind,targetId:input.targetId,optionId:input.optionId}:
  {activityId:input.activityId,proposedStart:input.proposedStart};
 return {status:isOptionEdit(input)?'option_edit_saved':'visit_edit_saved',trip:{id:input.tripId,revision},...details,bookingExecuted:false};
}
function editImpact(input,result){
 const review=result.changed.review,costSummary=result.changed.view.costSummary;
 if(isActivityEdit(input))return {status:'activity_edit_preview',previousEntry:result.previousEntry,replacementEntry:result.replacementEntry,review,costSummary};
 if(isOptionEdit(input))return {status:'option_edit_preview',previousOptionId:result.previousOptionId,review,costSummary};
 return {status:'visit_edit_preview',previousStart:result.previousStart};
}
function saved(trip){
 return {status:'saved',trip:{id:trip.id,revision:trip.revision},bookingExecuted:false};
}
export function travelerAnswerTripAccess(db,owner,recover,directory,receiptScope){
 const records=ownedTripRecordReader(db,owner),conversions=generalDateConversionLedger(db,owner,{directory,scope:receiptScope});
 const lookup=db.prepare(`SELECT id FROM owned_trips WHERE owner_id=? AND json_extract(body,'$.kind')='private_reference_trip' AND
 (json_extract(body,'$.schemaVersion')=6 AND json_extract(body,'$.trip.requestId')=? OR
 json_extract(body,'$.schemaVersion')=7 AND json_extract(body,'$.conversion.source.trip.requestId')=?)`);
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const update=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 function readSource(record,onEdit){
  const {trip}=record,state=recover(trip.requestId);
  if(state.status!=='completed'||state.requestId!==trip.requestId||state.receipt?.scope!==receiptScope||
   state.receipt.receiptId!==trip.receiptId||state.snapshot.requestFingerprint!==trip.requestFingerprint)throw conflict();
  const root=rootOf(directory,state),context=state.snapshot.context,expected=summary(root,context);
  if(root.archive.bodySha256!==trip.archiveSha256||!Object.entries(expected).every(([key,value])=>isDeepStrictEqual(trip[key],value)))throw conflict();
  return {record,context,snapshot:state.snapshot,projected:replay(owner,record,root,context,onEdit)};
 }
 function conversionSourceRecord(record){
  const acceptedEdits=[],loaded=readSource(record,(before,after,edit)=>acceptedEdits.push(conversionAcceptedChange(before,after,edit)));
  return {...loaded,acceptedEdits};
 }
 function readConverted(record,onEdit){
  const {trip,conversion}=record,loaded=readSource(conversion.source),state=conversions.recover(trip.requestId);
  const checked=readCommittedConversion(owner,directory,state,loaded,record);
  if(!isDeepStrictEqual(checked.initial.conversion,conversion))throw conflict();
  const {revision,edits,...current}=trip,{revision:initialRevision,edits:initialEdits,...initial}=checked.initial.trip;
  if(!isDeepStrictEqual(current,initial)||revision!==initialRevision+edits.length||initialEdits.length!==0)throw conflict();
  return {record,context:checked.context,snapshot:checked.snapshot,projected:replay(owner,record,checked.projected,checked.context,onEdit)};
 }
 function read(id,onEdit){
  if(!uuid(id))throw missing();
  const record=records.read(id);
  if(!isTravelerAnswerTrip(record))throw missing();
  return record.schemaVersion===7?readConverted(record,onEdit):readSource(record,onEdit);
 }
 function view(id){
  const {record,context,projected}=read(id),{edits,...trip}=record.trip;
  return {...trip,...(record.schemaVersion===7?{convertedFrom:{revision:record.conversion.source.trip.revision,requestId:record.conversion.source.trip.requestId,receiptId:record.conversion.source.trip.receiptId}}:{}),status:'projected',view:projected.view,review:projected.review,
   choices:travelerAnswerEditChoices(projected,context),activityChoices:travelerActivityChoices(projected,context),canSaveDraft:true,canApprove:false};
 }
 function save(requestId,binding,intent='draft'){
  // Projection is not an approval validator. Preserve a draft even when
  // actual conflicts or unknowns exist; never mark it booked or approved.
  if(!['draft','legacy'].includes(intent))throw reviewRequired();
  return atomic(db,()=>{
   const state=recover(requestId);
   if(state.status!=='completed'||state.receipt?.scope!==receiptScope||!matchesBinding(binding,state.receipt?.binding??{}))throw conflict();
   const rows=lookup.all(owner,state.requestId,state.requestId);
   if(rows.length>1)throw conflict();
   if(rows.length===1)return saved(read(rows[0].id).record.trip);
   const result=rootOf(directory,state);
   const trip={id:randomUUID(),revision:2,requestId:state.requestId,receiptId:state.receipt.receiptId,
    requestFingerprint:state.snapshot.requestFingerprint,archiveSha256:result.archive.bodySha256,...summary(result,state.snapshot.context),
    readiness:'draft',bookingExecuted:false,edits:[]};
   const record=readTravelerAnswerTripRecord({kind:'private_reference_trip',schemaVersion:6,trip});
   insert.run(trip.id,owner,trip.revision,JSON.stringify(record));
   refreshBookingAssociations(db,owner);
   return saved(trip);
  });
 }
 function derive(command,loaded){
  const input=travelerAnswerEditCommand(command),{record,context,projected}=loaded,{trip}=record;
  if(trip.revision!==input.baseRevision)throw fail('REFERENCE_EDIT_STALE');
  const result=deriveTravelerAnswerEdit(projected,context,input);
  const previewFingerprint=previewDigest(owner,trip,trip.edits,input);
  const edit={...input,previewFingerprint};
  delete edit.tripId;
  const candidate=readTravelerAnswerTripRecord({...record,trip:{...trip,revision:trip.revision+1,edits:[...trip.edits,edit]}});
  return {candidate,preview:{...editImpact(input,result),...input,previewFingerprint,bookingExecuted:false}};
 }
 // Internal only: no route, snapshot lock, provider or approval operation.
 function prepareDateConversion(command){
  const input=travelerDateConversionCommand(command);
  return atomic(db,()=>prepareTravelerDateConversion(owner,read(input.tripId),recover(input.requestId),input));
 }
 function conversionDraft(input,expectedFingerprint,settings){
  const acceptedEdits=[],loaded=read(input.tripId,(before,after,edit)=>acceptedEdits.push(conversionAcceptedChange(before,after,edit)));
  const candidate=prepareTravelerDateConversion(owner,loaded,recover(input.requestId),input);
  return prepareTravelerDateConversionRequest(owner,candidate,expectedFingerprint,acceptedEdits,settings);
 }
 function prepareDateConversionRequest(command,expectedFingerprint,settings){
  const input=travelerDateConversionCommand(command);
  return atomic(db,()=>conversionDraft(input,expectedFingerprint,settings));
 }
 // Recovery precedes current source validation for an already locked
 // session. A fresh lock reads the source and reserves the exact snapshot
 // within the same write transaction; no ordinary claim is possible.
 function lockDateConversionRequest(command,candidateFingerprint,snapshotFingerprint,settings){
  const input=travelerDateConversionCommand(command);
  return atomic(db,()=>conversions.replay(input,candidateFingerprint,snapshotFingerprint)??
   conversions.lock(conversionDraft(input,candidateFingerprint,settings),snapshotFingerprint));
 }
 function recoverDateConversionRequest(id){return atomic(db,()=>conversions.recover(id))}
 // Only called by the trusted ledger in the claim transaction. Reopen and
 // replay the source before issuing the independent test-only receipt.
 function dateConversionSource(draft){
  const acceptedEdits=[],loaded=read(draft.source.tripId,(before,after,edit)=>acceptedEdits.push(conversionAcceptedChange(before,after,edit)));
  const candidate=recheckTravelerDateConversion(owner,loaded,draft);
  return dateConversionClaimContext(owner,candidate,acceptedEdits,draft);
 }
 function existingConversion(record,input,state){
  if(record.schemaVersion!==7)return null;
  const source=record.conversion.source.trip;
  if(input.baseRevision!==source.revision||state.requestId!==record.trip.requestId||
   state.snapshot.source.tripId!==record.trip.id||state.snapshot.snapshotFingerprint!==record.conversion.snapshotFingerprint)throw fail('REFERENCE_CONVERSION_STALE');
  // Validate both archives and the persisted approval before acknowledging.
  readConverted(record);
  return conversionApprovalSaved(record);
 }
 function prepareApproval(input){
  const record=records.read(input.tripId);
  if(!isTravelerAnswerTrip(record))throw missing();
  const state=conversions.recover(input.requestId),existing=existingConversion(record,input,state);
  if(existing)return {existing};
  return dateConversionApproval(owner,directory,state,conversionSourceRecord(record),input);
 }
 function previewDateConversionApproval(command){
  const input=conversionApprovalCommand(command);
  return atomic(db,()=>{
   const prepared=prepareApproval(input);
   return prepared.existing??prepared.preview;
  });
 }
 function approveDateConversion(command,previewFingerprint){
  const input=conversionApprovalCommand(command);
  return atomic(db,()=>{
   const prepared=prepareApproval(input);
   if(prepared.existing){
    if(prepared.existing.previewFingerprint!==previewFingerprint)throw fail('REFERENCE_CONVERSION_STALE');
    return prepared.existing;
   }
   if(!prepared.record||!prepared.preview.canApprove)throw reviewRequired();
   if(prepared.preview.previewFingerprint!==previewFingerprint)throw fail('REFERENCE_CONVERSION_STALE');
   const {trip}=prepared.record;
   if(update.run(trip.revision,JSON.stringify(prepared.record),owner,trip.id,input.baseRevision).changes!==1)throw conflict();
   refreshBookingAssociations(db,owner);
   return conversionApprovalSaved(prepared.record);
  });
 }

 function previewEdit(command){return atomic(db,()=>derive(command,read(command?.tripId)).preview)}
 function approveEdit(command,previewFingerprint){
  const input=travelerAnswerEditCommand(command);
  return atomic(db,()=>{
   const loaded=read(input.tripId),{trip}=loaded.record;
   const existing=trip.edits.find(edit=>edit.baseRevision===input.baseRevision)??loaded.record.conversion?.source.trip.edits.find(edit=>edit.baseRevision===input.baseRevision);
   // The exact acknowledged or lost-response edit is idempotent; a
   // different edit at the same revision is stale and may not overwrite it.
   if(existing){
    if(existing.previewFingerprint!==previewFingerprint||!isDeepStrictEqual(editCommand(trip,existing),input))throw fail('REFERENCE_EDIT_STALE');
    return editSaved(input,input.baseRevision+1);
   }
   const {candidate,preview}=derive(input,loaded);
   if(preview.previewFingerprint!==previewFingerprint)throw fail('REFERENCE_EDIT_STALE');
   if(update.run(candidate.trip.revision,JSON.stringify(candidate),owner,trip.id,trip.revision).changes!==1)throw conflict();
   refreshBookingAssociations(db,owner);
   return editSaved(input,candidate.trip.revision);
  });
 }
 return Object.freeze({save,get:view,list:()=>records.list().filter(record=>isTravelerAnswerTrip(record)).map(r=>view(r.trip.id)),previewEdit,approveEdit,prepareDateConversion,prepareDateConversionRequest,lockDateConversionRequest,recoverDateConversionRequest,dateConversionSource,previewDateConversionApproval,approveDateConversion});
}
