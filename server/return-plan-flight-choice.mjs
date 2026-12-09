// #383: selection of return flight evidence, not carrier confirmation.
// The caller supplies owner-scoped booking reads; no request-supplied records.
const airport=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=300;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function instant(x){
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x)||!date(x.slice(0,10))||Number(x.slice(11,13))>23)return null;
 const ms=Date.parse(x);return Number.isFinite(ms)?ms:null;
}
function localDateTime(ms,zone){
 if(typeof zone!=='string'||!zone||zone.length>120)return null;
 try{
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(ms);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
 }catch{return null}
}
function linked(item,tripId){
 return item?.status==='linked'&&item.review?.state==='user_confirmed'&&item.review.tripId===tripId&&item.extracted?.kind==='flight';
}
function sameLegacyFlight(a,b){
 return ['from','to','startDate'].every(k=>a[k]!==null&&a[k]!==undefined&&a[k]===b[k]);
}
function cancelled(item,items){
 return item.reportedState==='reported_cancelled'||items.some(i=>i.reportedState==='reported_cancelled'&&i.extracted?.kind==='flight'&&sameLegacyFlight(item.extracted,i.extracted));
}
function choice(item,seg){
 const e=item.extracted,missing=seg?.unverifiedFields;
 const trusted=Array.isArray(missing)&&seg.source==='structured_markup';
 const at=trusted&&!missing.includes('departureAt')&&instant(seg.departureAt)!==null?seg.departureAt:null;
 const code=trusted&&!missing.includes('departureAirport')&&airport(seg.departureAirport)?seg.departureAirport:null;
 const local=at&&trusted&&!missing.includes('departureZone')?localDateTime(instant(at),seg.departureZone):null;
 const zone=local&&local.date===seg.departureLocalDate&&local.minute===seg.departureLocalMinute?seg.departureZone:null;
 return {bookingItemId:item.id,segmentId:seg?.id??null,airport:code,departureAt:at,zone,terminal:trusted&&!missing.includes('terminal')&&label(seg.terminal)&&seg.terminal.length<=80?seg.terminal:null,evidence:code&&at&&zone?'linked_user_confirmed':'details_missing',label:e.title};
}
function candidates(trip,items){
 const final=trip.days.at(-1)?.date,out=[];
 for(const item of items.filter(i=>linked(i,trip.id)&&label(i.extracted.title))){
  const segments=item.extracted.flightSegments;
  if(!Array.isArray(segments)||!segments.length){out.push({item,flight:choice(item,null)});continue}
  for(const seg of segments){
   if(date(seg.departureLocalDate)&&date(final)&&seg.departureLocalDate<final)continue;
   out.push({item,flight:choice(item,seg)});
  }
 }
 return out;
}
function manualChoice(m,selected,now){
 const ms=instant(m?.departureAt),local=ms===null?null:localDateTime(ms,m.zone);
 if(!airport(m?.airport)||ms===null||ms<=now||!local)return null;
 const known=selected?.flight;
 if(known?.airport&&known.airport!==m.airport||known?.departureAt&&instant(known.departureAt)!==ms||known?.zone&&known.zone!==m.zone)return null;
 if(known?.terminal&&m.terminal!=null&&known.terminal!==m.terminal)return null;
 // Aggregate origin is not the return segment's airport. Fall back only
 // when no trusted segment airport is known and the booking is not multi-leg.
 if(selected&&!known?.airport&&(selected.item.extracted.flightSegments?.length??0)<=1&&airport(selected.item.extracted.from)&&selected.item.extracted.from!==m.airport)return null;
 return {bookingItemId:known?.bookingItemId??null,segmentId:known?.segmentId??null,airport:m.airport,departureAt:m.departureAt,zone:m.zone,terminal:m.terminal??known?.terminal??null,evidence:'traveler_reported',label:known?.label??m.airport};
}
const result=(status,flight=null,flightChoices=[])=>({status,flight,flightChoices});
// 'flight_selected' is internal, not an HTTP status or promise of a route.
export function returnFlightChoice(trip,{items=[],bookingItemId,segmentId,manualDeparture,now}={}){
 const all=candidates(trip,items);
 const selectedId=bookingItemId??manualDeparture?.bookingItemId;
 if(bookingItemId&&manualDeparture?.bookingItemId&&bookingItemId!==manualDeparture.bookingItemId)return result('needs_departure_details');
 const eligible=all.filter(c=>(selectedId===undefined||selectedId===null||c.flight.bookingItemId===selectedId)&&(segmentId===undefined||c.flight.segmentId===segmentId));
 if((selectedId||segmentId)&&!eligible.length)return result('needs_departure_details');
 if(eligible.length>1)return result('choose_flight',null,eligible.map(c=>c.flight));
 const selected=eligible[0];
 if(selected&&cancelled(selected.item,items))return result('needs_departure_details',selected.flight);
 if(manualDeparture){
  const flight=manualChoice(manualDeparture,selected,now);
  return flight?result('flight_selected',flight):result('needs_departure_details',selected?.flight??null);
 }
 if(!selected)return result('no_flight');
 const flight=selected.flight;
 if(flight.evidence!=='linked_user_confirmed'||instant(flight.departureAt)<=now)return result('needs_departure_details',flight);
 return result('flight_selected',flight);
}

// Read-only prefill for a separate explicit traveler confirmation. No
// automatic promotion of imported facts to a reviewed departure.
function validAirportIdentity(identity,flight){
 if(!identity||identity.airport!==flight.airport||(identity.terminal??null)!==flight.terminal||!label(identity.sourceUrl)||!label(identity.zone))return false;
 try{
  const url=new URL(identity.sourceUrl);
  return url.protocol==='https:'&&!url.username&&!url.password;
 }catch{return false}
}
function departureCandidate(trip,{items=[],bookingItemId,segmentId,now}={}){
 const matches=candidates(trip,items).filter(c=>(!bookingItemId||c.flight.bookingItemId===bookingItemId)&&(!segmentId||c.flight.segmentId===segmentId));
 if(matches.length!==1)return null;
 const {item,flight}=matches[0];
 if(item.reportedState!=='reported_confirmed'||cancelled(item,items)||!flight.airport||!flight.departureAt||instant(flight.departureAt)<=now)return null;
 const segments=item.extracted.flightSegments??[];
 const found=segments.filter(s=>s.id===flight.segmentId);
 if(found.length!==1)return null;
 const segment=found[0],missing=segment.unverifiedFields;
 if(!Array.isArray(missing)||missing.includes('departureLocalDate')||missing.includes('departureLocalMinute'))return null;
 return {item,flight,segment};
}
export function returnDepartureLookup(trip,context){
 const candidate=departureCandidate(trip,context);
 return candidate?{airport:candidate.flight.airport,terminal:candidate.flight.terminal}:null;
}
export function prepareReturnDeparture(trip,{airportIdentity,...context}={}){
 const candidate=departureCandidate(trip,context);
 if(!candidate)return null;
 const {item,flight,segment}=candidate;
 if(!validAirportIdentity(airportIdentity,flight)||flight.zone&&flight.zone!==airportIdentity.zone)return null;
 const local=localDateTime(instant(flight.departureAt),airportIdentity.zone);
 if(!local||local.date!==segment.departureLocalDate||local.minute!==segment.departureLocalMinute)return null;
 const manualDeparture={bookingItemId:item.id,airport:flight.airport,departureAt:flight.departureAt,zone:airportIdentity.zone,terminal:flight.terminal};
 return {bookingItemId:item.id,segmentId:flight.segmentId,manualDeparture,departureLocalDate:local.date,departureLocalMinute:local.minute,reviewRequired:true};
}
