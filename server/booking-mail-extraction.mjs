// Booking markup is untrusted evidence, never a confirmed booking or
// instructions. No network, model calls, remote contexts or attachments.
const MAX_HTML=256*1024,MAX_NODES=100,MAX_DEPTH=6;
const clean=(x,max)=>typeof x==='string'&&x.trim()&&x.length<=max&&!/[<>\x00-\x1f\x7f]/.test(x)?x.trim():null;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
// The legacy HTTP schema.org namespace is an identifier, not a request.
function schemaPath(value){
 if(typeof value!=='string'||value.length>180){return null}
 try{
  const u=new URL(value);
  if(!['http:','https:'].includes(u.protocol)||u.hostname!=='schema.org'||u.username||u.password||u.port||u.search||u.hash){return null}
  return u.pathname;
 }catch{return null}
}
const schemaContext=x=>schemaPath(x)==='/';
const schemaType=(x,name)=>x===name||schemaPath(x)==='/'+name;
function nodes(value,out,depth=0,inherited=false){
 if(depth>MAX_DEPTH||out.length>=MAX_NODES){return}
 if(Array.isArray(value)){
  for(const item of value.slice(0,MAX_NODES)){nodes(item,out,depth+1,inherited)}
  return;
 }
 if(!object(value)){return}
 const valid=value['@context']===undefined?inherited:schemaContext(value['@context']);
 if(!valid){return}
 if(schemaType(value['@type'],'LodgingReservation')||schemaType(value['@type'],'FlightReservation')){out.push(value)}
 if(Array.isArray(value['@graph'])){nodes(value['@graph'],out,depth+1,valid)}
}
function nextScript(lower,cursor){
 const start=lower.indexOf('<script',cursor);
 if(start<0){return null}
 const open=lower.indexOf('>',start+7);
 if(open<0){return null}
 const end=lower.indexOf('</script',open+1);
 if(end<0){return null}
 const close=lower.indexOf('>',end+8);
 if(close<0){return null}
 return {attributes:lower.slice(start+7,open),start:open+1,end,next:close+1};
}
function structuredScripts(html){
 const lower=html.toLowerCase(),out=[];
 let cursor=0,scanned=0;
 while(cursor<lower.length&&scanned<20&&out.length<MAX_NODES){
  const script=nextScript(lower,cursor);
  if(!script){break}
  cursor=script.next;scanned++;
  if(script.attributes.length>512||!/(?:^|\s)type\s*=\s*["']application\/ld\+json["'](?:\s|$)/.test(script.attributes)){continue}
  try{nodes(JSON.parse(html.slice(script.start,script.end)),out)}catch{/* untrusted malformed JSON */}
 }
 return out;
}
function dateTime(value){
 if(typeof value!=='string'||value.length>40){return null}
 const day=value.slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day){return null}
 if(value.length===10){return {date:day,minute:null,instant:null}}
 const wall=/^T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value.slice(10));
 if(!wall){return null}
 const zone=value.slice(10+wall[0].length);
 if(zone!==''&&zone!=='Z'&&!/^[+-]\d{2}:\d{2}$/.test(zone)){return null}
 const hour=Number(wall[1]),minute=Number(wall[2]),seconds=Number(wall[3]??0);
 if(hour>23||minute>59||seconds>59){return null}
 const instant=zone?Date.parse(value):null;
 if(zone&&!Number.isFinite(instant)){return null}
 return {date:day,minute:hour*60+minute,instant};
}
function reservationState(value){
 for(const [name,state] of [['ReservationConfirmed','reported_confirmed'],['ReservationCancelled','reported_cancelled'],['ReservationPending','reported_pending']]){
  if(schemaType(value,name)){return state}
 }
 return 'unknown';
}
const code=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x)?x:null;
const party=x=>Number.isSafeInteger(x)&&x>=1&&x<=1000?x:null;
function locality(place){
 const address=place?.address;
 if(!object(address)){return null}
 const city=clean(address.addressLocality,120),country=clean(address.addressCountry,120)??clean(address.addressCountry?.name,120);
 return city?{city,...(country?{country}:{})}:null;
}
// Original reservation markup is evidence, not a verified venue or map result.
// Keep it separate from legacy facts/fingerprints until storage and review
// contracts are approved. Never copy guest/contact data or raw payloads.
function coordinate(value,limit){
 const n=typeof value==='string'&&/^[+-]?\d+(?:\.\d+)?$/.test(value)?Number(value):value;
 return typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=limit?n:null;
}
function venuePoint(geo){
 if(!object(geo))return null;
 const latitude=coordinate(geo.latitude,90),longitude=coordinate(geo.longitude,180);
 return latitude===null||longitude===null?null:{latitude,longitude};
}
function venueAddress(address){
 if(!object(address))return null;
 const value={streetAddress:clean(address.streetAddress,300),postalCode:clean(address.postalCode,40),city:clean(address.addressLocality,120),region:clean(address.addressRegion,120),country:clean(address.addressCountry,120)??clean(address.addressCountry?.name,120)};
 return Object.values(value).some(v=>v!==null)?value:null;
}
function venueEvidence(venue,role){
 if(!object(venue))return null;
 const name=clean(venue.name,200),iataCode=code(venue.iataCode),address=venueAddress(venue.address),point=venuePoint(venue.geo);
 if(!name&&!iataCode&&!address&&!point)return null;
 return {role,name,iataCode,address,point,source:'reservation_markup',reviewRequired:true};
}
function bookingPlaceEvidence(r,kind){
 const venue=r.reservationFor;
 if(kind==='lodging'){
  const evidence=venueEvidence(venue,'lodging');
  return evidence?[evidence]:[];
 }
 return [venueEvidence(venue.departureAirport,'departure_airport'),venueEvidence(venue.arrivalAirport,'arrival_airport')].filter(e=>e!==null);
}
function missing(extracted){
 const fields=['country','startTime','endTime','travelers'];
 if(extracted.kind==='flight'){fields.push('endDate','from','to')}
 return fields.filter(field=>extracted[field]===null||extracted[field]===undefined);
}
function lodging(r){
 const venue=r.reservationFor,title=clean(venue?.name,200),location=locality(venue),start=dateTime(r.checkinTime),end=dateTime(r.checkoutTime);
 if(!schemaType(venue?.['@type'],'LodgingBusiness')&&!schemaType(venue?.['@type'],'Hotel')){return null}
 if(!title||!location||!start||!end||end.date<=start.date){return null}
 return {kind:'lodging',title,...location,startDate:start.date,endDate:end.date,startTime:start.minute,endTime:end.minute,from:null,to:null,travelers:party(r.numAdults)&&Number.isSafeInteger(r.numChildren)&&r.numChildren>=0?party(r.numAdults+r.numChildren):null};
}
// Explicit offset establishes an instant, not an IANA zone. Preserve the
// original local date/minute separately; the zone needs independent evidence.
function segment(f,departure,arrival,from,to){
 const departureAt=departure.instant===null?null:new Date(departure.instant).toISOString();
 const arrivalAt=arrival.instant===null?null:new Date(arrival.instant).toISOString();
 const value={id:'segment-1',departureAirport:from,arrivalAirport:to,departureAt,arrivalAt,departureZone:null,departureLocalDate:departure.date,departureLocalMinute:departure.minute,terminal:clean(f.departureTerminal,80),source:'structured_markup'};
 const unverifiedFields=Object.keys(value).filter(k=>value[k]===null);
 return {...value,unverifiedFields};
}
function flight(r,includeFlightSegments){
 const f=r.reservationFor;
 if(!schemaType(f?.['@type'],'Flight')){return null}
 const departure=dateTime(f.departureTime),arrival=dateTime(f.arrivalTime),from=code(f.departureAirport?.iataCode),to=code(f.arrivalAirport?.iataCode),location=locality(f.arrivalAirport);
 if(!departure||!arrival||!from||!to||!location){return null}
 // Cross-zone chronology cannot be inferred from wall-clock times.
 if(departure.instant!==null&&arrival.instant!==null&&arrival.instant<=departure.instant){return null}
 return {kind:'flight',title:from+' → '+to,...location,startDate:arrival.date,endDate:null,startTime:arrival.minute,endTime:null,from,to,travelers:party(r.numPassengers),...(includeFlightSegments===true?{flightSegments:[segment(f,departure,arrival,from,to)]}:{})};
}
// Keep durable inbox fingerprints unchanged until the segment migration is ready.
export function extractStructuredBookingMail(html,{includeFlightSegments=false,includePlaceEvidence=false}={}){
 if(typeof html!=='string'||Buffer.byteLength(html)>MAX_HTML){return []}
 const output=[];
 for(const r of structuredScripts(html)){
  const value=schemaType(r['@type'],'FlightReservation')?flight(r,includeFlightSegments):lodging(r);
  if(!value){continue}
  // Reference is internal matching evidence only. Do not expose it on the
  // inbox card, and never copy passenger names or arbitrary markup.
  const extracted={...value,method:'structured_markup',unverifiedFields:missing(value)};
  output.push({extracted,reservationState:reservationState(r.reservationStatus),reference:clean(r.reservationNumber,120),reviewRequired:true,...(includePlaceEvidence===true?{placeEvidence:bookingPlaceEvidence(r,value.kind)}:{})});
 }
 return output;
}
