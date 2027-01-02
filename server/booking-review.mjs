import {readNativeBookingTrip} from './booking-trip-window.mjs';
import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
import {isNativeReferenceTrip} from './owned-trip-record-reader.mjs';
// The owner confirms the displayed facts; this is not provider verification.
// No mutation of itinerary or supplier, and no automatic acceptance.
import {createHash} from 'node:crypto';
import {proposeBookingAssociation} from './booking-association.mjs';
const fail=(code,status)=>Object.assign(Error(code),{code,status});
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[<>\x00-\x1f\x7f]/.test(x);
// Preserve historical tokens for old cards; bind new evidence to the exact
// reviewed body without copying it into the legacy inbox fingerprint.
function token(row){
 const body=row.place_body===null?row.body:JSON.stringify(['booking-review-place-v1',row.body,row.place_body]);
 return createHash('sha256').update(body).digest('hex');
}
function reviewedItem(row){
 const item=JSON.parse(row.body);
 return row.place_body===null?item:{...item,placeEvidence:JSON.parse(row.place_body)};
}
function eligible(item){
 const e=item?.extracted;
 if(item?.status!=='pending_link'||!e||item.reportedState==='reported_cancelled'||!['flight','lodging'].includes(e.kind)){return false}
 if(!text(e.title,200)||!text(e.city,120)||!date(e.startDate)||!Array.isArray(e.unverifiedFields)){return false}
 return e.kind==='lodging'?date(e.endDate)&&e.endDate>e.startDate:e.endDate===null||date(e.endDate)&&e.endDate>=e.startDate;
}
function fits(e,trip){
 const first=trip.bookingWindow?.startDate??trip.days?.[0]?.date,last=trip.bookingWindow?.endDate??trip.days?.at(-1)?.date;
 if(!date(first)||!date(last)||last<first){return false}
 return e.kind==='lodging'?first<last&&e.startDate<last&&e.endDate>first:e.startDate>=first&&e.startDate<=last&&(e.endDate===null||e.endDate<=last);
}
// A return flight may land after the holiday ends. Reuse the same
// departure-evidence check as the tentative proposal; never treat arrival
// time or an unverified airport as proof of a departure within the trip.
function fitsReviewedBooking(item,trip,placeBody){
 if(fits(item.extracted,trip))return true;
 if(item.extracted.kind!=='flight'||placeBody===null)return false;
 const placeEvidence=JSON.parse(placeBody);
 const proposal=proposeBookingAssociation(item,{trips:[trip],placeEvidence});
 return proposal.candidates.some(c=>c.tripId===trip.id&&c.reason==='flight_departure');
}
function read(db,ownerId,id){
 if(!text(id,128)){throw fail('BOOKING_REVIEW_INPUT_INVALID',400)}
 const row=db.prepare('SELECT i.id,i.trip_id,i.dedup_key,i.body,p.body AS place_body FROM owned_booking_inbox i LEFT JOIN owned_booking_place_evidence p ON p.owner_id=i.owner_id AND p.booking_item_id=i.id WHERE i.owner_id=? AND i.id=?').get(ownerId,id);
 if(!row){throw fail('BOOKING_REVIEW_NOT_FOUND',404)}
 return row;
}
// A legacy HMAC and its enriched observations form a private compatibility
// group, not proof of equal flights. Only one may be accepted pending an
// explicit replacement flow. Keep this check inside the write transaction.
function assertNoLinkedObservation(db,ownerId,row,item){
 if(item.extracted.kind!=='flight')return;
 const group=row.dedup_key.split(':')[0];
 const conflict=db.prepare("SELECT 1 FROM owned_booking_inbox WHERE owner_id=? AND id<>? AND (dedup_key=? OR dedup_key GLOB ?) AND json_extract(body,'$.status')='linked' LIMIT 1").get(ownerId,row.id,group,group+':*');
 if(conflict)throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409);
}
function findTripRow(db,ownerId,id){
 const row=db.prepare('SELECT revision,body FROM owned_trips WHERE owner_id=? AND id=?').get(ownerId,id);
 if(!row){throw fail('BOOKING_REVIEW_TRIP_NOT_FOUND',404)}
 return row;
}
// Replacement remains limited to the legacy flow. Explicit booking linking
// can use the read-only native date projection without changing the trip.
function tripRow(db,ownerId,id){
 const row=findTripRow(db,ownerId,id);
 if(isNativeReferenceTrip(JSON.parse(row.body))){throw fail('REFERENCE_TRIP_REQUIRES_NATIVE_READER',409)}
 if(isNativeUnifiedTrip(JSON.parse(row.body))){throw fail('UNIFIED_TRIP_REQUIRES_NATIVE_READER',409)}
 return row;
}
function reviewTrip(db,ownerId,id){
 const row=findTripRow(db,ownerId,id),record=JSON.parse(row.body);
 if(!isNativeReferenceTrip(record)&&!isNativeUnifiedTrip(record))return {...record.trip,revision:row.revision};
 const trip=readNativeBookingTrip(db,ownerId,id);
 if(!trip)throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409);
 return trip;
}
function validated(input){
 return input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===5&&text(input.id,128)&&text(input.tripId,200)&&Number.isSafeInteger(input.baseRevision)&&input.baseRevision>=1&&typeof input.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(input.reviewToken)&&input.confirm===true;
}
const unlinkable=item=>item.status==='pending_link'&&['auto_linked_needs_review','ambiguous_needs_review'].includes(item.association?.state);
function validUnlink(input){
 return input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===4&&text(input.id,128)&&Number.isSafeInteger(input.associationRevision)&&input.associationRevision>=1&&typeof input.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(input.reviewToken)&&input.confirm===true;
}
function replacementInput(input,accept=false){
 const names=accept?['previousId','replacementId','tripId','baseRevision','previewToken','confirm']:['previousId','replacementId','tripId','baseRevision'];
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==names.length||!names.every(k=>Object.hasOwn(input,k)))throw fail('BOOKING_REPLACEMENT_INPUT_INVALID',400);
 if(!text(input.previousId,128)||!text(input.replacementId,128)||input.previousId===input.replacementId||!text(input.tripId,200)||!Number.isSafeInteger(input.baseRevision)||input.baseRevision<1)throw fail('BOOKING_REPLACEMENT_INPUT_INVALID',400);
 if(accept&&(input.confirm!==true||typeof input.previewToken!=='string'||!/^[a-f0-9]{64}$/.test(input.previewToken)))throw fail('BOOKING_REPLACEMENT_INPUT_INVALID',400);
}
function replacementGroup(row){
 const group=row.dedup_key.split(':')[0];
 return /^[a-f0-9]{64}$/.test(group)?group:null;
}
function replacementPair(previous,next,input){
 const old=JSON.parse(previous.body),candidate=JSON.parse(next.body);
 if(old.status!=='linked'||old.review?.state!=='user_confirmed'||old.review.tripId!==input.tripId||previous.trip_id!==input.tripId||old.extracted?.kind!=='flight')throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 if(!eligible(candidate)||candidate.extracted.kind!=='flight'||candidate.reportedState!=='reported_confirmed'||candidate.extracted.method!=='structured_markup')throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 if(next.trip_id!==null&&next.trip_id!==input.tripId)throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 const group=replacementGroup(previous);
 if(!group||group!==replacementGroup(next))throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 return {old,candidate,group};
}
function replacementContext(db,ownerId,input){
 const previous=read(db,ownerId,input.previousId),next=read(db,ownerId,input.replacementId);
 const {old,candidate,group}=replacementPair(previous,next,input);
 const trip=tripRow(db,ownerId,input.tripId);
 if(trip.revision!==input.baseRevision||!fitsReviewedBooking(candidate,JSON.parse(trip.body).trip,next.place_body))throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 const third=db.prepare("SELECT 1 FROM owned_booking_inbox WHERE owner_id=? AND id NOT IN (?,?) AND (dedup_key=? OR dedup_key GLOB ?) AND json_extract(body,'$.status')='linked' LIMIT 1").get(ownerId,previous.id,next.id,group,group+':*');
 if(third)throw fail('BOOKING_REPLACEMENT_CONFLICT',409);
 const previewToken=createHash('sha256').update(JSON.stringify(['flight-replacement-v1',ownerId,input.tripId,trip.revision,previous.id,token(previous),next.id,token(next)])).digest('hex');
 return {previous,next,old,candidate,previewToken};
}
function replacementPreview(db,ownerId,input){
 replacementInput(input);
 const {previous,next,previewToken}=replacementContext(db,ownerId,input);
 return {previous:reviewedItem(previous),replacement:reviewedItem(next),tripId:input.tripId,baseRevision:input.baseRevision,previewToken,itineraryChanged:false,providerMutation:false};
}
function replaceReviewedFlight(db,ownerId,input,clock){
 replacementInput(input,true);
 db.exec('BEGIN IMMEDIATE');
 try{
  const {previous,next,old,candidate,previewToken}=replacementContext(db,ownerId,input);
  if(previewToken!==input.previewToken)throw fail('BOOKING_REPLACEMENT_STALE',409);
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0||now>8640000000000000)throw fail('BOOKING_REVIEW_CLOCK_INVALID',500);
  // Keep original reviewed facts, source and evidence for export/history.
  // A local dismissal is not a supplier cancellation.
  const retired={...old,status:'dismissed',tripSuggestion:null,summary:'استُبدلت بيانات هذا الحجز محليًا — '+old.summary};
  const accepted={...candidate,status:'linked',tripSuggestion:null,review:{state:'user_confirmed',tripId:input.tripId,reviewedAt:new Date(now).toISOString()}};
  delete accepted.association;
  const write=db.prepare('UPDATE owned_booking_inbox SET trip_id=?,body=? WHERE owner_id=? AND id=? AND body=?');
  if(write.run(input.tripId,JSON.stringify(retired),ownerId,previous.id,previous.body).changes!==1)throw fail('BOOKING_REPLACEMENT_STALE',409);
  if(write.run(input.tripId,JSON.stringify(accepted),ownerId,next.id,next.body).changes!==1)throw fail('BOOKING_REPLACEMENT_STALE',409);
  db.exec('COMMIT');
  return {previous:retired,replacement:next.place_body===null?accepted:{...accepted,placeEvidence:JSON.parse(next.place_body)},itineraryChanged:false,providerMutation:false};
 }catch(e){db.exec('ROLLBACK');throw e}
}
export function bookingReviewAccess(db,ownerId,{clock=Date.now}={}){
 return Object.freeze({
  // Internal only, pending a separately approved public contract and UI.
  previewFlightReplacement(input){return replacementPreview(db,ownerId,input)},
  acceptFlightReplacement(input){return replaceReviewedFlight(db,ownerId,input,clock)},
  readBookingAssociation(id){
   const row=read(db,ownerId,id),item=JSON.parse(row.body);
   if(!unlinkable(item))throw fail('BOOKING_ASSOCIATION_NOT_ELIGIBLE',409);
   // Unlinking needs the current association, not the extracted booking or source evidence.
   return {item:{id:item.id,status:item.status,association:item.association},reviewToken:token(row)};
  },
  unlinkBookingAssociation(input){
   if(!validUnlink(input))throw fail('BOOKING_ASSOCIATION_INPUT_INVALID',400);
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=read(db,ownerId,input.id),item=JSON.parse(row.body);
    if(!unlinkable(item)||token(row)!==input.reviewToken||item.association.associationRevision!==input.associationRevision)throw fail('BOOKING_ASSOCIATION_STALE',409);
    const association={state:'unlinked_by_traveler',candidates:[],issues:[],reviewRequired:true,associationRevision:input.associationRevision+1};
    const next={...item,association,tripSuggestion:null};
    const changed=db.prepare('UPDATE owned_booking_inbox SET trip_id=NULL,body=? WHERE owner_id=? AND id=? AND body=?').run(JSON.stringify(next),ownerId,row.id,row.body);
    if(changed.changes!==1)throw fail('BOOKING_ASSOCIATION_STALE',409);
    db.exec('COMMIT');
    return {id:row.id,association,itineraryChanged:false,providerMutation:false};
   }catch(e){db.exec('ROLLBACK');throw e}
  },
  readBookingReview(id){
   const row=read(db,ownerId,id),item=JSON.parse(row.body);
   if(!eligible(item)){throw fail('BOOKING_REVIEW_NOT_ELIGIBLE',409)}
   return {item:reviewedItem(row),reviewToken:token(row),boundTripId:row.trip_id};
  },
  confirmBookingReview(input){
   if(!validated(input)){throw fail('BOOKING_REVIEW_INPUT_INVALID',400)}
   db.exec('BEGIN IMMEDIATE');
   try{
    const row=read(db,ownerId,input.id),item=JSON.parse(row.body);
    if(token(row)!==input.reviewToken||!eligible(item)){throw fail('BOOKING_REVIEW_STALE',409)}
    assertNoLinkedObservation(db,ownerId,row,item);
    if(row.trip_id!==null&&row.trip_id!==input.tripId){throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409)}
    const trip=reviewTrip(db,ownerId,input.tripId);
    if(trip.revision!==input.baseRevision||!fitsReviewedBooking(item,trip,row.place_body)){throw fail('BOOKING_REVIEW_TRIP_CONFLICT',409)}
    const now=clock();
    if(!Number.isSafeInteger(now)||now<0||now>8640000000000000){throw fail('BOOKING_REVIEW_CLOCK_INVALID',500)}
    // A tentative association is a separate state, not a confirmed booking.
    // Do not silently confirm a changed candidate revision.
    const candidate=item.association?.candidates.find(c=>c.tripId===input.tripId);
    if(candidate&&candidate.baseRevision!==input.baseRevision)throw fail('BOOKING_REVIEW_STALE',409);
    const next={...item,status:'linked',tripSuggestion:null,review:{state:'user_confirmed',tripId:input.tripId,reviewedAt:new Date(now).toISOString()}};
    delete next.association;
    const changed=db.prepare('UPDATE owned_booking_inbox SET trip_id=?,body=? WHERE owner_id=? AND id=? AND body=?').run(input.tripId,JSON.stringify(next),ownerId,row.id,row.body);
    if(changed.changes!==1){throw fail('BOOKING_REVIEW_STALE',409)}
    db.exec('COMMIT');return row.place_body===null?next:{...next,placeEvidence:JSON.parse(row.place_body)};
   }catch(e){db.exec('ROLLBACK');throw e}
  }
 });
}
