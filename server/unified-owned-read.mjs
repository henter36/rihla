// Internal only. The authenticated store supplies the owner, never the request.
// Read the trip and its saved attempt in one SQLite snapshot. A later edit
// changes the trip revision independently of the generation result revision.
import {projectUnifiedPrivacyTrip} from './unified-privacy-projection.mjs';
import {readUnifiedTripRecord} from './unified-trip-record.mjs';
import {unifiedTripSummary} from './unified-trip-summary.mjs';

const query=`SELECT t.id,t.revision,t.body,a.id AS saved_request
 FROM owned_trips t LEFT JOIN owned_attempts a
 ON a.owner_id=t.owner_id AND a.id=json_extract(t.body,'$.trip.requestId')
 AND a.status='saved' AND a.result_trip_id=t.id
 WHERE t.owner_id=? AND json_extract(t.body,'$.kind')='private_unified_trip'`;

function checkedTrip(row){
 const {trip}=readUnifiedTripRecord(JSON.parse(row.body));
 if(trip.id!==row.id||trip.revision!==row.revision||trip.requestId!==row.saved_request){
  throw Object.assign(new Error('UNIFIED_SAVED_BINDING_INVALID'),{code:'UNIFIED_SAVED_BINDING_INVALID'});
 }
 return trip;
}
export function unifiedOwnedRead(db,ownerId){
 const one=db.prepare(query+' AND t.id=?');
 const all=db.prepare(query+' ORDER BY t.rowid DESC');
 return Object.freeze({
  readUnifiedTrip(id){
   const row=one.get(ownerId,id);
   return row?checkedTrip(row):null;
  },
  // Fail the entire preview on a broken binding, never report partial success.
  previewUnifiedPrivacyTrips(){
   return all.all(ownerId).map(row=>projectUnifiedPrivacyTrip(checkedTrip(row)));
  },
  listUnifiedTrips(){
   return {trips:all.all(ownerId).map(row=>unifiedTripSummary(checkedTrip(row)))};
  }
 });
}
