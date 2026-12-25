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
  get:id=>tripStore(id).get(id),
  previewEdit:command=>tripStore(command?.tripId).previewEdit(command),
  approveEdit:(command,fingerprint)=>tripStore(command?.tripId).approveEdit(command,fingerprint)
 });
}
