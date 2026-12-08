// #383: distinguish documented policy from suggested reserves.
// All defaults/evidence are caller-provided; no invented carrier policy.
const MIN=60000;
const minutes=n=>Number.isSafeInteger(n)&&n>=0&&Number.isSafeInteger(n*MIN);
const validBasis=s=>typeof s==='string'&&s.trim().length>0&&s.length<=500;
function instant(s){
 if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s))return null;
 const date=Date.parse(s.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==s.slice(0,10)||Number(s.slice(11,13))>23)return null;
 const ms=Date.parse(s);return Number.isFinite(ms)?ms:null;
}
function reserve(kind,config,requested){
 if(!minutes(config?.minutes)||!validBasis(config?.basis)||!['policy','suggested'].includes(config.source))return null;
 if(requested!==undefined&&!minutes(requested))return null;
 const policy=config.source==='policy';
 const value=requested??config.minutes;
 // A documented minimum remains binding even when the traveler chooses
 // to arrive earlier; never relabel a user preference as a carrier rule.
 return {kind,minutes:policy?Math.max(config.minutes,value):value,source:config.source,adjustable:!policy,basis:config.basis};
}
function arrivalReserve(departureAt,requestedAt,config){
 const depart=instant(departureAt);
 if(depart===null)return null;
 let requested;
 if(requestedAt!==undefined){
  const target=instant(requestedAt);
  if(target===null||target>=depart)return null;
  requested=Math.ceil((depart-target)/MIN);
 }
 const airport=reserve('airport',config,requested);
 if(!airport||airport.minutes===0)return null;
 const at=depart-airport.minutes*MIN;
 if(!Number.isFinite(new Date(at).getTime()))return null;
 const arrivalAt=new Date(at).toISOString();
 return /^\d{4}-/.test(arrivalAt)?{airport,arrivalAt}:null;
}
export function returnBuffers({flight=null,requestedAirportArrivalAt,routeBufferMinutes,carReturnBufferMinutes,defaults,carReturnRequired=false}={}){
 const route=reserve('route',defaults?.route,routeBufferMinutes);
 if(!route)return null;
 const car=carReturnRequired?reserve('car_return',defaults?.carReturn,carReturnBufferMinutes):null;
 if(carReturnRequired&&!car)return null;
 if(!flight)return requestedAirportArrivalAt===undefined?{buffers:[route,...(car?[car]:[])],airportArrivalAt:null,routeBufferMinutes:route.minutes,carReturnBufferMinutes:car?.minutes??0}:null;
 const arrival=arrivalReserve(flight.departureAt,requestedAirportArrivalAt,defaults?.airport);
 if(!arrival)return null;
 return {buffers:[arrival.airport,route,...(car?[car]:[])],airportArrivalAt:arrival.arrivalAt,routeBufferMinutes:route.minutes,carReturnBufferMinutes:car?.minutes??0};
}
