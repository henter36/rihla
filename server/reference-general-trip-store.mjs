// Native owned_trips writes, deliberately reachable only via the private
// rehearsal ledger. Receipt, original request and trip write share SQLite.
import {isDeepStrictEqual} from 'node:util';
import {reviewGeneralJourneyResponse} from './reference-general-journey-review.mjs';
import {randomUUID} from 'node:crypto';
import {ownedTripRecordReader} from './owned-trip-record-reader.mjs';
import {isGeneralReferenceTrip,prepareGeneralReferenceTrip,readGeneralReferenceTripRecord,reviewStoredGeneralPlan} from './reference-general-trip-record.mjs';
import {wholeVisitEditCommand} from './reference-whole-visit-edit.mjs';
import {fail,jsonHash,matchesBinding,uuid} from './reference-general-rehearsal-record.mjs';

const missing=()=>fail('GENERAL_TRIP_NOT_FOUND');
const conflict=()=>fail('GENERAL_TRIP_CONFLICT');
function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const result=fn();db.exec('COMMIT');return result}catch(error){db.exec('ROLLBACK');throw error}
}
const saved=trip=>({status:'saved',trip:{id:trip.id,revision:trip.revision},bookingExecuted:false});
function view(record){
 const {pending,normalizedLegEndpoints}=reviewStoredGeneralPlan(record);
 return {...record.trip,pending,normalizedLegEndpoints};
}
function boundRecord(record,state){
 if(state.status!=='completed'||record.trip.receiptId!==state.receipt?.receiptId||record.trip.requestFingerprint!==state.snapshot?.requestFingerprint||
  !isDeepStrictEqual(record.taskIdentity,state.snapshot.taskIdentity)||
  !isDeepStrictEqual(record.context,JSON.parse(state.snapshot.requestBody.input)))throw conflict();
 const original=reviewGeneralJourneyResponse(state.snapshot,state.result.response);
 if(!original.canSave)throw conflict();
 const restored=structuredClone(record.trip.plan),starts=new Map(original.claims.days.flatMap(d=>d.visits.map(v=>[v.id,v.start])));
 for(const day of restored.days)for(const visit of day.visits){
  if(visit.kind==='place'&&visit.protectedActivityId===null&&starts.has(visit.id))visit.start=starts.get(visit.id);
 }
 if(!isDeepStrictEqual(restored,original.claims))throw conflict();
 return record;
}
function deriveEdit(record,input){
 const plan=structuredClone(record.trip.plan),visits=plan.days.flatMap(day=>day.visits.filter(v=>v.id===input.activityId));
 if(visits.length!==1)throw fail('REFERENCE_EDIT_INVALID');
 const [visit]=visits;
 if(visit.kind!=='place'||visit.protectedActivityId!==null)throw fail('REFERENCE_EDIT_PROTECTED');
 const previousStart=visit.start;
 if(previousStart===input.proposedStart)throw fail('REFERENCE_EDIT_INVALID');
 visit.start=input.proposedStart;
 // Move the requested visit only. No invented transport times, no replan.
 // The identical objective review checks all fixed visits and every leg.
 if(!reviewStoredGeneralPlan(record,plan).canSave)throw fail('REFERENCE_EDIT_WINDOW_CONFLICT');
 return {previousStart,candidate:readGeneralReferenceTripRecord({...record,trip:{...record.trip,revision:input.baseRevision+1,plan}})};
}
export function generalRehearsalTripAccess(db,owner,recover,receiptScope='single_offline_rehearsal'){
 const records=ownedTripRecordReader(db,owner);
 const lookup=db.prepare("SELECT id FROM owned_trips WHERE owner_id=? AND json_extract(body,'$.schemaVersion')=5 AND json_extract(body,'$.kind')='private_reference_trip' AND json_extract(body,'$.trip.requestId')=?");
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const update=db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE owner_id=? AND id=? AND revision=?');
 function read(id){
  if(!uuid(id))throw missing();
  const record=records.read(id);
  if(!isGeneralReferenceTrip(record))throw missing();
  return boundRecord(record,recover(record.trip.requestId));
 }
 function save(requestId,binding){
  return atomic(db,()=>{
   const state=recover(requestId);
   if(state.status!=='completed'||!matchesBinding(binding,state.receipt?.binding??{}))throw conflict();
   const rows=lookup.all(owner,requestId);
   if(rows.length>1)throw conflict();
   if(rows.length===1)return saved(read(rows[0].id).trip);
   const record=prepareGeneralReferenceTrip({id:randomUUID(),state,receiptScope});
   insert.run(record.trip.id,owner,record.trip.revision,JSON.stringify(record));
   return saved(record.trip);
  });
 }
 function derive(command){
  const input=wholeVisitEditCommand(command),record=read(input.tripId);
  if(record.trip.revision!==input.baseRevision)throw fail('REFERENCE_EDIT_STALE');
  const {candidate,previousStart}=deriveEdit(record,input);
  const preview={status:'visit_edit_preview',...input,previousStart,previewFingerprint:jsonHash({owner,input,record,candidate}),bookingExecuted:false};
  return {candidate,preview};
 }
 return Object.freeze({save,list:()=>records.list().filter(record=>isGeneralReferenceTrip(record)).map(r=>view(read(r.trip.id))),
  get:id=>view(read(id)),previewEdit:command=>atomic(db,()=>derive(command).preview),
  approveEdit:(command,fingerprint)=>atomic(db,()=>{
   const {candidate,preview}=derive(command);
   if(preview.previewFingerprint!==fingerprint)throw fail('REFERENCE_EDIT_STALE');
   const {trip}=candidate;
   if(update.run(trip.revision,JSON.stringify(candidate),owner,trip.id,preview.baseRevision).changes!==1)throw conflict();
   return {status:'visit_edit_saved',trip:{id:trip.id,revision:trip.revision},activityId:preview.activityId,proposedStart:preview.proposedStart,bookingExecuted:false};
  })});
}
