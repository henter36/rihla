// #401: internal proposal of trip associations, not user confirmation,
// itinerary mutation or carrier verification. Reads are owner-scoped by
// the caller. Used by opt-in ingestion; no public activation.
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const norm=x=>typeof x==='string'?x.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';
function window(trip){
 const first=trip.bookingWindow?.startDate??trip.days?.[0]?.date,last=trip.bookingWindow?.endDate??trip.days?.at(-1)?.date;
 return date(first)&&date(last)&&first<=last?{first,last}:null;
}
function cityMatches(city,country,trip){
 const parts=String(trip.destination??'').split(/[,،]/u).map(value=>norm(value)).filter(Boolean);
 const name=norm(city),nation=norm(country);
 return Boolean(name&&parts[0]===name&&(!nation||parts.length<2||parts.at(-1)===nation));
}
function within(value,span){
 return date(value)&&value>=span.first&&value<=span.last;
}
function lodgingMatch(e,trip,span){
 if(!cityMatches(e.city,e.country,trip)||!date(e.startDate)||!date(e.endDate)||e.endDate<=e.startDate)return null;
 return e.startDate<span.last&&e.endDate>span.first?'lodging_overlap':null;
}
function flightMatch(e,trip,span,placeEvidence){
 if(cityMatches(e.city,e.country,trip)&&within(e.startDate,span))return 'flight_arrival';
 // Do not use arrival day as departure evidence. The origin city must be
 // explicit and the original departure date must be available.
 const origin=placeEvidence.find(p=>p?.role==='departure_airport'&&p.source==='reservation_markup'&&p.iataCode===e.from);
 const departure=Array.isArray(e.flightSegments)&&e.flightSegments.length===1?e.flightSegments[0]:null;
 if(!origin||!departure||departure.source!=='structured_markup'||departure.departureAirport!==e.from)return null;
 if(departure.unverifiedFields?.includes('departureLocalDate'))return null;
 return cityMatches(origin.address?.city,origin.address?.country,trip)&&within(departure.departureLocalDate,span)?'flight_departure':null;
}
function tripCandidate(item,trip,placeEvidence){
 const e=item.extracted;
 for(const scope of trip.bookingSpans??[trip]){
  const span=window(scope);
  if(!span)continue;
  const reason=e.kind==='lodging'?lodgingMatch(e,scope,span):flightMatch(e,scope,span,placeEvidence);
  if(reason)return {tripId:trip.id,baseRevision:trip.revision,reason};
 }
 return null;
}
function validTrip(t){
 return t&&typeof t.id==='string'&&t.id.length>0&&Number.isSafeInteger(t.revision)&&t.revision>=1;
}
function empty(state,issues=[]){
 return {state,candidates:[],issues,reviewRequired:true};
}
function flags(item,candidates,conflicts){
 const issues=[];
 if(item.reportedState==='reported_cancelled')issues.push('reported_cancelled');
 if(item.reportedState==='unknown'||item.reportedState==='reported_pending')issues.push('reservation_state_unverified');
 if(candidates.length>1)issues.push('multiple_trips');
 if(candidates.some(c=>conflicts.includes(c.tripId)))issues.push('schedule_conflict');
 return issues;
}
// The explicit alias records intended association, not confirmed facts.
function boundAssociation(item,trips,candidates,boundTripId,conflictingTripIds){
  const bound=trips.find(t=>validTrip(t)&&t.id===boundTripId);
  if(!bound)return empty('unmatched',['bound_trip_unavailable']);
  const candidate=candidates.find(c=>c.tripId===boundTripId);
  const boundCandidate=candidate??{tripId:bound.id,baseRevision:bound.revision,reason:'explicit_trip_alias'};
  const issues=flags(item,candidate?candidates:[...candidates,boundCandidate],conflictingTripIds);
  if(!candidate)issues.push('bound_trip_mismatch');
  return {state:'auto_linked_needs_review',candidates:[boundCandidate],issues,reviewRequired:true};
}
export function proposeBookingAssociation(item,{trips=[],placeEvidence=[],boundTripId=null,conflictingTripIds=[],unlinkedByTraveler=false}={}){
 if(unlinkedByTraveler||item?.status==='dismissed'||item?.review?.state==='user_confirmed')return empty('unchanged');
 if(item?.duplicateOf)return empty('duplicate');
 const e=item?.extracted;
 if(!e||!['lodging','flight'].includes(e.kind))return empty('unmatched');
 const candidates=[];
 for(const trip of trips){
  if(!validTrip(trip))continue;
  const match=tripCandidate(item,trip,placeEvidence);
  if(match)candidates.push(match);
 }
 if(boundTripId!==null)return boundAssociation(item,trips,candidates,boundTripId,conflictingTripIds);
 const issues=flags(item,candidates,conflictingTripIds);
 if(!candidates.length)return empty('unmatched',issues);
 // Preserve every plausible trip; do not arbitrarily assign an ambiguous
 // booking to one owner trip or use it as a protected reservation.
 return {state:candidates.length===1?'auto_linked_needs_review':'ambiguous_needs_review',candidates,issues,reviewRequired:true};
}
