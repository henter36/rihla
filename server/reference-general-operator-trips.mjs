// One owner-visible list across the historical and traveler-answer records.
// Dispatch by the already-bound request/owned record, never a browser format.
import {generalRehearsalTripAccess} from './reference-general-trip-store.mjs';
import {travelerAnswerTripAccess} from './reference-traveler-trip-store.mjs';
import {isTravelerAnswerSnapshot} from './reference-traveler-answer-snapshot.mjs';
import {isTravelerAnswerTrip} from './reference-traveler-trip-record.mjs';
import {ownedTripRecordReader} from './owned-trip-record-reader.mjs';
import {fail,uuid} from './reference-general-rehearsal-record.mjs';
export function generalOperatorTripAccess(db,owner,recover,directory,scope){
 const legacy=generalRehearsalTripAccess(db,owner,recover,scope),native=travelerAnswerTripAccess(db,owner,recover,directory,scope);
 const records=ownedTripRecordReader(db,owner);
 // Filter by the canonical owned request before decoding/projecting trips.
 // An unrelated missing archive must not block the selected request's host.
 const byRequest=db.prepare(`SELECT id FROM owned_trips WHERE owner_id=? AND CASE WHEN json_valid(body) THEN
  json_extract(body,'$.kind')='private_reference_trip' AND (json_extract(body,'$.schemaVersion') IN (5,6) AND json_extract(body,'$.trip.requestId')=?
  OR json_extract(body,'$.schemaVersion')=7 AND json_extract(body,'$.conversion.source.trip.requestId')=?) ELSE 0 END ORDER BY rowid DESC`);
 function tripStore(id){
  if(!uuid(id))throw fail('GENERAL_TRIP_NOT_FOUND');
  const record=records.read(id);
  if(!record)throw fail('GENERAL_TRIP_NOT_FOUND');
  return isTravelerAnswerTrip(record)?native:legacy;
 }
 return Object.freeze({
  save(id,binding,intent,baseRevision){
   const state=recover(id),store=isTravelerAnswerSnapshot(state.snapshot)?native:legacy;
   return store.save(id,binding,intent,baseRevision);
  },
  list(){
   const byId=new Map([...legacy.list(),...native.list()].map(trip=>[trip.id,trip]));
   return records.list().map(record=>byId.get(record.trip.id)).filter(Boolean);
  },
  listForRequest(id){
   const {requestId}=recover(id);
   return byRequest.all(owner,requestId,requestId).map(row=>tripStore(row.id).get(row.id));
  },
  get:id=>tripStore(id).get(id),
  // Native conversion preparation is private and does not dispatch legacy records.
  prepareDateConversion:command=>native.prepareDateConversion(command),
  prepareDateConversionRequest:(command,expected,settings)=>native.prepareDateConversionRequest(command,expected,settings),
  lockDateConversionRequest:(command,candidate,snapshot,settings)=>native.lockDateConversionRequest(command,candidate,snapshot,settings),
  recoverDateConversionRequest:id=>native.recoverDateConversionRequest(id),
  dateConversionSource:draft=>native.dateConversionSource(draft),
  previewDateConversionApproval:command=>native.previewDateConversionApproval(command),
  approveDateConversion:(command,fingerprint)=>native.approveDateConversion(command,fingerprint),
  previewEdit:command=>tripStore(command?.tripId).previewEdit(command),
  approveEdit:(command,fingerprint)=>tripStore(command?.tripId).approveEdit(command,fingerprint)
 });
}
