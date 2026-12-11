// Shared reader of the two stored record versions. The legacy engines must
// not interpret a reference plan as an empty legacy itinerary. No rewriting.
import {readTripRecord} from './trip-model.mjs';
import {readReferenceTripRecord} from './reference-trip-record.mjs';
const fail=code=>Object.assign(new Error(code),{code});
export function isNativeReferenceTrip(record){
 return record?.kind==='private_reference_trip';
}
function decode(row){
 if(!row){return null}
 const raw=JSON.parse(row.body);
 const record=isNativeReferenceTrip(raw)?readReferenceTripRecord(raw):readTripRecord(raw);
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
   const record=read(id);
   if(isNativeReferenceTrip(record)){throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER')}
   return record;
  }
 });
}
