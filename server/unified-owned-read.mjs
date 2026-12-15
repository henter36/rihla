// Internal only. The authenticated store supplies the owner, never the request.
// Read the trip and its saved attempt in one SQLite snapshot. A later edit
// changes the trip revision independently of the generation result revision.
import {projectUnifiedPrivacyTrip} from './unified-privacy-projection.mjs';
import {readUnifiedTripRecord} from './unified-trip-record.mjs';
import {unifiedTripSummary} from './unified-trip-summary.mjs';

const query=`SELECT t.id,t.revision,t.body,a.id AS saved_request
 FROM owned_trips t LEFT JOIN owned_attempts a
 ON a.owner_id=t.owner_id AND a.id=CASE WHEN json_valid(t.body) THEN json_extract(t.body,'$.trip.requestId') END
 AND a.status='saved' AND a.result_trip_id=t.id
 WHERE t.owner_id=? AND CASE
  WHEN NOT json_valid(t.body) THEN 1
  WHEN json_extract(t.body,'$.kind') IN ('private_trip','private_reference_trip') THEN 0
  WHEN json_type(t.body,'$.schemaVersion') IS NULL AND json_type(t.body,'$.days')='array'
   AND json_type(t.body,'$.kind') IS NULL THEN 0
  ELSE 1 END`;

function checkedTrip(row){
 let raw;
 try{raw=JSON.parse(row.body)}
 catch{throw Object.assign(new Error('UNIFIED_SAVED_RECORD_INVALID'),{code:'UNIFIED_SAVED_RECORD_INVALID'})}
 const {trip}=readUnifiedTripRecord(raw);
 if(trip.id!==row.id||trip.revision!==row.revision||trip.requestId!==row.saved_request){
  throw Object.assign(new Error('UNIFIED_SAVED_BINDING_INVALID'),{code:'UNIFIED_SAVED_BINDING_INVALID'});
 }
 return trip;
}
// Only the internal list tolerates record failures. Keep IDs, failure reasons
// and the number of unavailable records out of the result.
function summarizeRows(rows){
 const result={trips:[]};
 for(const row of rows){
  try{result.trips.push(unifiedTripSummary(checkedTrip(row)))}
  catch(error){
   if(!['UNIFIED_SAVED_RECORD_INVALID','UNIFIED_SAVED_BINDING_INVALID'].includes(error.code)){throw error}
   result.incomplete=true;
  }
 }
 return result;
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
   return summarizeRows(all.all(ownerId));
  }
 });
}
