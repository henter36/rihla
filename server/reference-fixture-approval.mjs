// Offline fixture only. Never register this capability on the HTTP store
// or use it with traveler databases until all native-record readers agree.
// The caller supplies a temporary database and trusted owner context.
import {prepareReferenceTripRecord,readReferenceTripRecord} from './reference-trip-record.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const owner=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

export function referenceFixtureApprovalAccess(db,{ownerId,clock=Date.now,referenceFixtures=false}={}){
 if(referenceFixtures!==true||!owner(ownerId)||typeof clock!=='function'){
  throw fail('REFERENCE_FIXTURE_ACCESS_REQUIRED');
 }
 const ready=db.prepare("SELECT a.result_trip_id,a.result_revision,a.result_expires_at,d.body FROM owned_attempts a JOIN owned_generation_drafts d ON d.owner_id=a.owner_id AND d.id=a.id WHERE a.owner_id=? AND a.id=? AND a.status='draft_ready' AND a.input_fingerprint IS NOT NULL AND a.result_expires_at>? AND d.expires_at=a.result_expires_at");
 const mark=db.prepare("UPDATE owned_attempts SET status='saved',result_revision=NULL,result_expires_at=NULL WHERE owner_id=? AND id=? AND status='draft_ready' AND result_trip_id=? AND result_revision=? AND result_expires_at=?");
 const insert=db.prepare('INSERT INTO owned_trips(id,owner_id,revision,body) VALUES(?,?,?,?)');
 const remove=db.prepare('DELETE FROM owned_generation_drafts WHERE owner_id=? AND id=?');
 const read=db.prepare('SELECT id,revision,body FROM owned_trips WHERE owner_id=? AND id=?');
 function approve(requestId,{approval,expectedFingerprint,ownedAppointments}={}){
  if(!uuid(requestId)){throw fail('REFERENCE_APPROVAL_STALE')}
  db.exec('BEGIN IMMEDIATE');
  try{
   const now=clock();
   if(!Number.isSafeInteger(now)||now<0){throw fail('REFERENCE_APPROVAL_STALE')}
   const row=ready.get(ownerId,requestId,now);
   if(!row){throw fail('REFERENCE_APPROVAL_STALE')}
   const record=prepareReferenceTripRecord({storedBody:row.body,expectedFingerprint,approval});
   if(record.trip.id!==row.result_trip_id||record.trip.revision!==row.result_revision+1){
    throw fail('REFERENCE_APPROVAL_STALE');
   }
   if(inspectReferenceProtected(record.trip.referencePlan,ownedAppointments).length){
    throw fail('REFERENCE_PROTECTED_CONFLICT');
   }
   if(mark.run(ownerId,requestId,row.result_trip_id,row.result_revision,row.result_expires_at).changes!==1){
    throw fail('REFERENCE_APPROVAL_STALE');
   }
   insert.run(record.trip.id,ownerId,record.trip.revision,JSON.stringify(record));
   if(remove.run(ownerId,requestId).changes!==1){throw fail('REFERENCE_APPROVAL_STALE')}
   db.exec('COMMIT');
   return {status:'fixture_itinerary_saved',tripId:record.trip.id,revision:record.trip.revision,
    bookingExecuted:false,availabilityConfirmed:false};
  }catch(error){db.exec('ROLLBACK');throw error}
 }
 function get(tripId){
  if(!uuid(tripId)){throw fail('REFERENCE_TRIP_RECORD_INVALID')}
  const row=read.get(ownerId,tripId);
  if(!row){return null}
  const record=readReferenceTripRecord(JSON.parse(row.body));
  if(record.trip.id!==row.id||record.trip.revision!==row.revision){throw fail('TRIP_RECORD_MISMATCH')}
  return record;
 }
 return Object.freeze({approve,get});
}
