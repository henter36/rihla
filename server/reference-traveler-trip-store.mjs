// Actual private owned_trips persistence, bound to the same ledger receipt
// and write-ahead archive as the general operator. No replay-only database.
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {ownedTripRecordReader} from './owned-trip-record-reader.mjs';
import {isTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {recoverTravelerAnswer} from './reference-traveler-answer-archive.mjs';
import {isTravelerAnswerTrip,readTravelerAnswerTripRecord} from './reference-traveler-trip-record.mjs';
import {deriveTravelerAnswerEdit,travelerAnswerEditChoices} from './reference-traveler-trip-edit.mjs';
import {wholeVisitEditCommand} from './reference-whole-visit-edit.mjs';
import {fail,jsonHash,matchesBinding,uuid} from './reference-general-rehearsal-record.mjs';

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
function editCommand(trip,edit){
 return {tripId:trip.id,baseRevision:edit.baseRevision,activityId:edit.activityId,proposedStart:edit.proposedStart};
}
function replay(owner,record,root,context){
 let projected=root;
 const prior=[];
 for(const edit of record.trip.edits){
  const command=editCommand(record.trip,edit);
  if(previewDigest(owner,record.trip,prior,command)!==edit.previewFingerprint)throw conflict();
  projected=deriveTravelerAnswerEdit(projected,context,command).changed;
  prior.push(edit);
 }
 return projected;
}
function saved(trip){
 return {status:'saved',trip:{id:trip.id,revision:trip.revision},bookingExecuted:false};
}
export function travelerAnswerTripAccess(db,owner,recover,directory,receiptScope){
 const records=ownedTripRecordReader(db,owner);
 const lookup=db.prepare("SELECT id FROM owned_trips WHERE owner_id=? AND json_extract(body,'$.schemaVersion')=6 AND json_extract(body,'$.kind')='private_reference_trip' AND json_extract(body,'$.trip.requestId')=?");
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const update=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 function read(id){
  if(!uuid(id))throw missing();
  const record=records.read(id);
  if(!isTravelerAnswerTrip(record))throw missing();
  const {trip}=record,state=recover(trip.requestId);
  if(state.status!=='completed'||state.requestId!==trip.requestId||state.receipt?.scope!==receiptScope||
   state.receipt.receiptId!==trip.receiptId||state.snapshot.requestFingerprint!==trip.requestFingerprint)throw conflict();
  const root=rootOf(directory,state),context=state.snapshot.context,expected=summary(root,context);
  if(root.archive.bodySha256!==trip.archiveSha256||!Object.entries(expected).every(([key,value])=>isDeepStrictEqual(trip[key],value)))throw conflict();
  return {record,context,projected:replay(owner,record,root,context)};
 }
 function view(id){
  const {record,context,projected}=read(id),{edits,...trip}=record.trip;
  return {...trip,status:'projected',view:projected.view,review:projected.review,
   choices:travelerAnswerEditChoices(projected,context),canSaveDraft:true,canApprove:false};
 }
 function save(requestId,binding,intent='draft'){
  // Projection is not an approval validator. Preserve a draft even when
  // actual conflicts or unknowns exist; never mark it booked or approved.
  if(!['draft','legacy'].includes(intent))throw reviewRequired();
  return atomic(db,()=>{
   const state=recover(requestId);
   if(state.status!=='completed'||state.receipt?.scope!==receiptScope||!matchesBinding(binding,state.receipt?.binding??{}))throw conflict();
   const rows=lookup.all(owner,state.requestId);
   if(rows.length>1)throw conflict();
   if(rows.length===1)return saved(read(rows[0].id).record.trip);
   const result=rootOf(directory,state);
   const trip={id:randomUUID(),revision:2,requestId:state.requestId,receiptId:state.receipt.receiptId,
    requestFingerprint:state.snapshot.requestFingerprint,archiveSha256:result.archive.bodySha256,...summary(result,state.snapshot.context),
    readiness:'draft',bookingExecuted:false,edits:[]};
   const record=readTravelerAnswerTripRecord({kind:'private_reference_trip',schemaVersion:6,trip});
   insert.run(trip.id,owner,trip.revision,JSON.stringify(record));
   return saved(trip);
  });
 }
 function derive(command,loaded){
  const input=wholeVisitEditCommand(command),{record,context,projected}=loaded,{trip}=record;
  if(trip.revision!==input.baseRevision)throw fail('REFERENCE_EDIT_STALE');
  const {previousStart}=deriveTravelerAnswerEdit(projected,context,input);
  const previewFingerprint=previewDigest(owner,trip,trip.edits,input);
  const edit={baseRevision:input.baseRevision,activityId:input.activityId,proposedStart:input.proposedStart,previewFingerprint};
  const candidate=readTravelerAnswerTripRecord({...record,trip:{...trip,revision:trip.revision+1,edits:[...trip.edits,edit]}});
  return {candidate,preview:{status:'visit_edit_preview',...input,previousStart,previewFingerprint,bookingExecuted:false}};
 }
 function previewEdit(command){return atomic(db,()=>derive(command,read(command?.tripId)).preview)}
 function approveEdit(command,previewFingerprint){
  const input=wholeVisitEditCommand(command);
  return atomic(db,()=>{
   const loaded=read(input.tripId),{trip}=loaded.record;
   const existing=trip.edits.find(edit=>edit.baseRevision===input.baseRevision);
   // The exact acknowledged or lost-response edit is idempotent; a
   // different edit at the same revision is stale and may not overwrite it.
   if(existing){
    if(existing.previewFingerprint!==previewFingerprint||!isDeepStrictEqual(editCommand(trip,existing),input))throw fail('REFERENCE_EDIT_STALE');
    return {status:'visit_edit_saved',trip:{id:trip.id,revision:input.baseRevision+1},activityId:input.activityId,proposedStart:input.proposedStart,bookingExecuted:false};
   }
   const {candidate,preview}=derive(input,loaded);
   if(preview.previewFingerprint!==previewFingerprint)throw fail('REFERENCE_EDIT_STALE');
   if(update.run(candidate.trip.revision,JSON.stringify(candidate),owner,trip.id,trip.revision).changes!==1)throw conflict();
   return {status:'visit_edit_saved',trip:{id:trip.id,revision:candidate.trip.revision},activityId:input.activityId,proposedStart:input.proposedStart,bookingExecuted:false};
  });
 }
 return Object.freeze({save,get:view,list:()=>records.list().filter(record=>isTravelerAnswerTrip(record)).map(r=>view(r.trip.id)),previewEdit,approveEdit});
}
