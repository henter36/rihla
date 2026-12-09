// #383: bind the read-only preview to a consistent owner-scoped snapshot.
// This is not an HTTP handler and makes no external calls. A future trusted
// service must bind request-local provider observations to resolved endpoints.
import {createHash} from 'node:crypto';
import {validateReturnPlanRequest} from './return-plan-request.mjs';
import {returnPlanPreview,groundDeparture} from './return-plan-preview.mjs';
import {prepareReturnDeparture,returnDepartureLookup} from './return-plan-flight-choice.mjs';
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
function trustedEvidence(evidence={}){
 const {resolvedOrigin,resolvedDestination,defaults,observations,carAvailable,carReturnRequired}=evidence;
 return {resolvedOrigin,resolvedDestination,defaults,observations,carAvailable,carReturnRequired};
}
export function ownedReturnPlanSnapshot(db,ownerId,tripId,request,evidence,{getRecord,places,preferences,clock}){
 validateReturnPlanRequest(request);
 if(typeof tripId!=='string'||!tripId||tripId.length>256)throw fail('RETURN_TRIP_NOT_FOUND',404);
 db.exec('BEGIN');
 try{
  const record=getRecord(tripId);
  if(!record)throw fail('RETURN_TRIP_NOT_FOUND',404);
  if(record.trip.revision!==request.baseRevision)throw fail('RETURN_REVISION_CONFLICT',409);
  const items=db.prepare('SELECT body FROM owned_booking_inbox WHERE owner_id=? AND (trip_id=? OR trip_id IS NULL) ORDER BY received_at,id').all(ownerId,tripId).map(row=>JSON.parse(row.body));
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0)throw fail('RETURN_CLOCK_INVALID',500);
  // A linked booking alone is not proof of separately reviewed departure
  // evidence. Until that evidence exists, manual confirmation remains usable.
  const ctx={...trustedEvidence(evidence),items,savedPlaces:places.list(record.trip),homeBase:preferences.getPreferences().homeBase,now};
  const fingerprint=createHash('sha256').update(JSON.stringify([ownerId,record.trip,ctx.items,ctx.savedPlaces,ctx.homeBase])).digest('hex');
  const preview=returnPlanPreview(record.trip,request,ctx);
  const departureContext={items,bookingItemId:request.bookingItemId,segmentId:request.segmentId,now};
  const departureLookup=request.returnKind!=='ground'&&request.manualDeparture===undefined?returnDepartureLookup(record.trip,departureContext):null;
  const departureReview=departureLookup&&evidence?.airportIdentity?prepareReturnDeparture(record.trip,{...departureContext,airportIdentity:evidence.airportIdentity}):null;
  const homeBase=ctx.homeBase;
  let groundLeaveAt=null;
  if(!preview.flight){try{groundLeaveAt=groundDeparture(record.trip.days.at(-1),request.requestedLeaveAt)}catch{/* unresolved timing */}}
  db.exec('COMMIT');return {preview,fingerprint,now,departureReview,departureLookup,homeBase,groundLeaveAt};
 }catch(e){db.exec('ROLLBACK');throw e}
}

export function ownedReturnPlanPreview(...args){return ownedReturnPlanSnapshot(...args).preview}
