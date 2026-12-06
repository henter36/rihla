// Booking markup is untrusted evidence, never a confirmed booking or
// instructions. No network, model calls, remote contexts or attachments.
const MAX_HTML=256*1024,MAX_NODES=100,MAX_DEPTH=6;
const clean=(x,max)=>typeof x==='string'&&x.trim()&&x.length<=max&&!/[<>\x00-\x1f\x7f]/.test(x)?x.trim():null;
const object=x=>x&&typeof x==='object'&&!Array.isArray(x);
const schemaContext=x=>['https://schema.org','http://schema.org','https://schema.org/','http://schema.org/'].includes(x);
const schemaType=(x,name)=>[name,'https://schema.org/'+name,'http://schema.org/'+name].includes(x);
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
function structuredScripts(html){
 const lower=html.toLowerCase(),out=[];
 let cursor=0;
 while(cursor<lower.length&&out.length<20){
  const start=lower.indexOf('<script',cursor);
  if(start<0){break}
  const open=lower.indexOf('>',start+7);
  if(open<0){break}
  const end=lower.indexOf('</script',open+1);
  if(end<0){break}
  const close=lower.indexOf('>',end+8);
  if(close<0){break}
  const attributes=lower.slice(start+7,open);
  if(attributes.length<=512&&/(?:^|\s)type\s*=\s*["']application\/ld\+json["'](?:\s|$)/.test(attributes)){
   try{nodes(JSON.parse(html.slice(open+1,end)),out)}catch{/* untrusted malformed JSON */}
  }
  cursor=close+1;
 }
 return out;
}
function dateTime(value){
 if(typeof value!=='string'||value.length>40){return null}
 const m=/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
 if(!m||!Number.isFinite(Date.parse(m[1]))||new Date(m[1]).toISOString().slice(0,10)!==m[1]){return null}
 if(m[2]===undefined){return {date:m[1],minute:null,instant:null}}
 const hour=Number(m[2]),minute=Number(m[3]),seconds=Number(m[4]??0);
 if(hour>23||minute>59||seconds>59){return null}
 const instant=m[5]?Date.parse(value):null;
 if(m[5]&&!Number.isFinite(instant)){return null}
 return {date:m[1],minute:hour*60+minute,instant};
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
function flight(r){
 const f=r.reservationFor;
 if(!schemaType(f?.['@type'],'Flight')){return null}
 const departure=dateTime(f.departureTime),arrival=dateTime(f.arrivalTime),from=code(f.departureAirport?.iataCode),to=code(f.arrivalAirport?.iataCode),location=locality(f.arrivalAirport);
 if(!departure||!arrival||!from||!to||!location){return null}
 // Cross-zone chronology cannot be inferred from wall-clock times.
 if(departure.instant!==null&&arrival.instant!==null&&arrival.instant<=departure.instant){return null}
 return {kind:'flight',title:from+' → '+to,...location,startDate:arrival.date,endDate:null,startTime:arrival.minute,endTime:null,from,to,travelers:party(r.underName?.numberOfPassengers)};
}
export function extractStructuredBookingMail(html){
 if(typeof html!=='string'||Buffer.byteLength(html)>MAX_HTML){return []}
 const output=[];
 for(const r of structuredScripts(html)){
  const value=schemaType(r['@type'],'FlightReservation')?flight(r):lodging(r);
  if(!value){continue}
  // Reference is internal matching evidence only. Do not expose it on the
  // inbox card, and never copy passenger names or arbitrary markup.
  const extracted={...value,method:'structured_markup',unverifiedFields:missing(value)};
  output.push({extracted,reservationState:reservationState(r.reservationStatus),reference:clean(r.reservationNumber,120),reviewRequired:true});
 }
 return output;
}
