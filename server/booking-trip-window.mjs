// Dates and identity already stored by the native trip readers. Nothing in
// this read projection becomes a day, protected visit or provider booking.
import {isNativeReferenceTrip,isNonLegacyTrip,ownedTripRecordReader} from './owned-trip-record-reader.mjs';
import {isNativeUnifiedTrip} from './unified-trip-record.mjs';
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const pair=(startDate,endDate)=>({startDate,endDate});
const daysWindow=days=>pair(days?.[0]?.date,days?.at?.(-1)?.date);
const complete=w=>w!==null&&date(w.startDate)&&date(w.endDate)&&w.startDate<=w.endDate;
function referenceWindow(record){
 const t=record.trip;
 switch(record.schemaVersion){
 case 2:return daysWindow(t?.referencePlan?.days);
 case 4:return pair(t?.journey?.startDate,t?.journey?.endDate);
 case 5:case 6:case 7:
  // These versions may intentionally preserve either or both unknown dates.
  if(t?.startDate===null||t?.endDate===null)return null;
  return pair(t?.startDate,t?.endDate);
 default:return pair(null,null);
 }
}
// Invalid dated records remain invalid; an intentionally undated record is
// not a conflicting date window. Read only the date facts from each version.
export function bookingTripWindow(record){
 if(isNativeReferenceTrip(record))return referenceWindow(record);
 if(isNativeUnifiedTrip(record))return record.trip?.kind==='flexible'?null:pair(record.trip?.timing?.startDate,record.trip?.timing?.endDate);
 return daysWindow(record?.trip?.days);
}
export function bookingTripWindows(db,ownerId){
 return db.prepare('SELECT body FROM owned_trips WHERE owner_id=?').all(ownerId)
  .map(row=>bookingTripWindow(JSON.parse(row.body))).filter(window=>window!==null);
}
function nativeDestination(record){
 if(isNativeUnifiedTrip(record))return record.trip.context.destination.value;
 if(record.schemaVersion===2||record.schemaVersion===4)return null; // Use each known city span.
 return record.trip.destination;
}
function nativeDaySpans(days){
 const spans=[];
 for(const day of days){
  if(typeof day.city!=='string'||!day.city.trim())continue;
  const prior=spans.at(-1);
  if(prior!==undefined&&prior.destination===day.city&&Date.parse(day.date)-Date.parse(prior.bookingWindow.endDate)===86400000){
   prior.bookingWindow.endDate=day.date;
  }else spans.push({destination:day.city,bookingWindow:pair(day.date,day.date)});
 }
 return spans;
}
function nativeStops(record){
 if(!isNativeReferenceTrip(record))return undefined;
 if(record.schemaVersion===2)return nativeDaySpans(record.trip.referencePlan.days);
 if(record.schemaVersion!==4)return undefined;
 return record.trip.journey.stops.map(stop=>({
  destination:[stop.city,stop.country].filter(Boolean).join(', '),
  bookingWindow:pair(stop.arrivalDate,stop.departureDate)
 }));
}
// Only the canonical, owner-scoped native reader may supply a candidate.
// The read projection never invokes a legacy itinerary mutation.
export function readNativeBookingTrip(db,ownerId,id){
 const record=ownedTripRecordReader(db,ownerId).read(id);
 if(!record||!isNonLegacyTrip(record))return null;
 const bookingWindow=bookingTripWindow(record);
 if(!complete(bookingWindow))return null;
 return {id:record.trip.id,revision:record.trip.revision,destination:nativeDestination(record),bookingWindow,bookingSpans:nativeStops(record)};
}
export function nativeBookingTrips(db,ownerId){
 const rows=db.prepare("SELECT id FROM owned_trips WHERE owner_id=? AND json_extract(body,'$.kind') IN ('private_reference_trip','private_unified_trip') ORDER BY id").all(ownerId);
 return rows.map(row=>readNativeBookingTrip(db,ownerId,row.id)).filter(Boolean);
}
