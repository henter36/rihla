// One requested gap at a time. No automatic paid retries, booking mutations
// or persistence of provider data. Adapters and identity bindings are trusted
// server dependencies, never raw traveler HTTP input.
import {computeRoute} from './providers.mjs';
import {createHash} from 'node:crypto';

const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const text=(x,n)=>typeof x==='string'&&x.trim().length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const placeId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,256}$/.test(x);
const airport=x=>typeof x==='string'&&/^[A-Z]{3}$/.test(x);
const finite=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
const same=(a,b)=>text(a,200)&&text(b,200)&&a.normalize('NFKC').trim().toLowerCase()===b.normalize('NFKC').trim().toLowerCase();
const id=(...values)=>createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0,32);
const DAY=86400000,MAX_AGE=15*60000,MAX_DRIVE_MINUTES=360,MAX_DRIVE_METERS=600000;
function fresh(at,now){
 const ms=Date.parse(at);
 return typeof at==='string'&&Number.isFinite(ms)&&new Date(ms).toISOString()===at&&ms<=now&&now-ms<=MAX_AGE;
}
function partyOf(trip){
 const p=trip.travelers;
 return Number.isSafeInteger(p?.adults)&&p.adults>=1&&Number.isSafeInteger(p.children)&&p.children>=0&&p.adults+p.children<=100?{adults:p.adults,children:p.children}:null;
}
function dayWindow(trip,gap){
 if(!Array.isArray(gap.dayIds)||!gap.dayIds.length){return null}
 const indices=gap.dayIds.map(x=>trip.days.findIndex(d=>d.id===x));
 if(indices.some((x,i)=>x<0||i>0&&x!==indices[i-1]+1)){return null}
 const first=trip.days[indices[0]],last=trip.days[indices.at(-1)];
 return {first,last,after:trip.days[indices.at(-1)+1]};
}
function hotelQuery(trip,gap,party){
 const w=dayWindow(trip,gap);
 if(!w?.after||!party||!text(trip.destination,200)||!date(w.first.date)||!date(w.after.date)||Date.parse(w.after.date)-Date.parse(w.first.date)!==gap.dayIds.length*DAY){return null}
 return {kind:'hotel',destination:trip.destination,checkIn:w.first.date,checkOut:w.after.date,party};
}
function identityMatches(trip,home,identity){
 if(!identity||identity.tripId!==trip.id||identity.revision!==trip.revision){return false}
 const a=identity.home,b=identity.destination;
 return same(a?.city,home?.city)&&same(a?.country,home?.country)&&same(b?.label,trip.destination)&&text(b?.country,120);
}
function transportQuery(trip,gap,home,identity,party){
 const w=dayWindow(trip,gap),departure=gap.kind==='departure_missing';
 const boundary=departure?trip.days.at(-1):trip.days[0];
 if(!w||w.first!==boundary||w.last!==boundary||!date(boundary.date)||!party||!identityMatches(trip,home,identity)){return null}
 const destination=identity.destination;
 const originAirport=departure?destination.airport:home.airport;
 const destinationAirport=departure?home.airport:destination.airport;
 const flight=airport(originAirport)&&airport(destinationAirport)&&originAirport!==destinationAirport&&identity.home.airport===home.airport
  ?{kind:'flight',originAirport,destinationAirport,date:boundary.date,party}:null;
 return {flight,origin:departure?destination:identity.home,destination:departure?identity.home:destination};
}
function trustedUrl(value,hosts){
 if(typeof value!=='string'||value.length>2000){return null}
 try{
  const u=new URL(value);
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.includes(u.hostname)?u.href:null;
 }catch{return null}
}
function sameQuery(a,b){
 if(!a||a.kind!==b.kind||a.party?.adults!==b.party.adults||a.party?.children!==b.party.children){return false}
 const keys=b.kind==='hotel'?['destination','checkIn','checkOut']:['originAirport','destinationAirport','date'];
 return keys.every(k=>a[k]===b[k]);
}
function checkedOffer(row,query,adapter,now){
 if(!row||row.available!==true||!sameQuery(row.query,query)||!fresh(row.retrievedAt,now)){return null}
 if(!text(row.id,200)||!text(row.title,200)||!text(row.detail,280)){return null}
 const url=trustedUrl(row.url,adapter.hosts);
 if(!url){return null}
 const p=row.price;
 if(p!==null&&(!finite(p?.amount)||typeof p.currency!=='string'||!/^[A-Z]{3}$/.test(p.currency))){return null}
 return {id:id(adapter.source,row.id,query),kind:query.kind,title:row.title,detail:row.detail,url,price:p===null?null:{amount:p.amount,currency:p.currency},driveMinutes:null,distanceKm:null,source:adapter.source,retrievedAt:row.retrievedAt};
}
async function offers(adapter,query,clock){
 if(!query||!adapter||typeof adapter.search!=='function'||!text(adapter.source,120)||!Array.isArray(adapter.hosts)||!adapter.hosts.length){return []}
 try{
  const rows=await adapter.search(structuredClone(query));
  if(!Array.isArray(rows)){return []}
  const checked=rows.slice(0,50).map(row=>checkedOffer(row,query,adapter,clock())).filter(Boolean);
  return [...new Map(checked.map(row=>[row.id,row])).values()].slice(0,5);
 }catch{return []}
}
function mapLink(origin,destination){
 const url=new URL('https://www.google.com/maps/dir/');
 for(const [k,v] of Object.entries({api:'1',origin:origin.city??origin.label,origin_place_id:origin.placeId,destination:destination.city??destination.label,destination_place_id:destination.placeId,travelmode:'driving'})){url.searchParams.set(k,v)}
 return url.href;
}
function driveEligible(home,transport){
 return home?.hasCar===true&&transport&&placeId(transport.origin.placeId)&&placeId(transport.destination.placeId)&&transport.origin.placeId!==transport.destination.placeId;
}
function routeValid(r,now){
 return r?.status==='provider_response'&&r.source==='Google Maps'&&fresh(r.retrievedAt,now)&&Number.isSafeInteger(r.durationMinutes)&&r.durationMinutes>0&&r.durationMinutes<=MAX_DRIVE_MINUTES&&finite(r.distanceMeters)&&r.distanceMeters>0&&r.distanceMeters<=MAX_DRIVE_METERS;
}
async function driveOption(home,transport,{route,clock,env,fetcher}){
 if(!driveEligible(home,transport)){return null}
 const {origin,destination}=transport;
 try{
  const r=await route({mode:'car',originPlaceId:origin.placeId,destinationPlaceId:destination.placeId},{env,fetcher});
  if(!routeValid(r,clock())){return null}
  return {id:id('drive',origin.placeId,destination.placeId),kind:'drive',title:'القيادة بالسيارة الشخصية',detail:'تقدير المسار دون التوقفات؛ تحقق من الراحة والطقس والطرق وشروط عبور الحدود قبل السفر.',url:mapLink(origin,destination),price:null,driveMinutes:r.durationMinutes,distanceKm:r.distanceMeters/1000,source:r.source,retrievedAt:r.retrievedAt};
 }catch{return null}
}
export async function enrichTripGap(trip,gap,{homeBase=null,identity=null,hotelProvider,flightProvider,route=computeRoute,clock=Date.now,env=process.env,fetcher=fetch}={}){
 const result={...gap,options:[]},party=partyOf(trip);
 if(['lodging_missing','night_without_lodging'].includes(gap.kind)){
  result.options=await offers(hotelProvider,hotelQuery(trip,gap,party),clock);
  return result;
 }
 if(!['arrival_missing','departure_missing'].includes(gap.kind)){return result}
 const transport=transportQuery(trip,gap,homeBase,identity,party);
 if(!transport){return result}
 const [flights,drive]=await Promise.all([offers(flightProvider,transport.flight,clock),driveOption(homeBase,transport,{route,clock,env,fetcher})]);
 return {...result,options:[...flights,...(drive?[drive]:[])]};
}
