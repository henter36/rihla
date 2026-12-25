// Shared reader of the supported stored record versions. The legacy engines must
// not interpret a reference plan as an empty legacy itinerary. No rewriting.
import {isGeneralReferenceTrip,readGeneralReferenceTripRecord} from './reference-general-trip-record.mjs';
import {isTravelerAnswerTrip,readTravelerAnswerTripRecord} from './reference-traveler-trip-record.mjs';
import {readTripRecord} from './trip-model.mjs';
import {readReferenceTripRecord} from './reference-trip-record.mjs';
import {readWholeReferenceTripRecord} from './reference-whole-journey-snapshot.mjs';
import {isNativeUnifiedTrip,readUnifiedTripRecord} from './unified-trip-record.mjs';
const fail=code=>Object.assign(new Error(code),{code});
export function isNativeReferenceTrip(record){
 return record?.kind==='private_reference_trip';
}
export function isNonLegacyTrip(record){
 return isNativeReferenceTrip(record)||isNativeUnifiedTrip(record);
}
export function requireLegacyTripRecord(record){
 if(isNativeReferenceTrip(record)){throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER')}
 if(isNativeUnifiedTrip(record)){throw fail('UNIFIED_TRIP_REQUIRES_NATIVE_READER')}
 return record;
}
export function isWholeReferenceTrip(record){
 return isNativeReferenceTrip(record)&&record.schemaVersion===4;
}
function decodeRecord(raw){
 if(isTravelerAnswerTrip(raw)){return readTravelerAnswerTripRecord(raw)}
 if(isGeneralReferenceTrip(raw)){return readGeneralReferenceTripRecord(raw)}
 if(isWholeReferenceTrip(raw)){return readWholeReferenceTripRecord(raw)}
 if(isNativeReferenceTrip(raw)){return readReferenceTripRecord(raw)}
 if(isNativeUnifiedTrip(raw)){return readUnifiedTripRecord(raw)}
 return readTripRecord(raw);
}
function decode(row){
 if(!row){return null}
 const raw=JSON.parse(row.body);
 const record=decodeRecord(raw);
 if(record.trip.id!==row.id||record.trip.revision!==row.revision){throw fail('TRIP_RECORD_MISMATCH')}
 return record;
}
export function ownedTripRecordReader(db,ownerId){
 if(typeof ownerId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(ownerId)){throw fail('OWNED_STORE_IDENTITY_REQUIRED')}
 const get=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 const list=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? ORDER BY rowid DESC');
 const read=id=>decode(get.get(ownerId,id));
 return Object.freeze({
  read,
  list:()=>list.all(ownerId).map(row=>decode(row)),
  legacy:id=>{
   return requireLegacyTripRecord(read(id));
  }
 });
}

