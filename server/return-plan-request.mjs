// #383: validate the existing proposed request before any service work.
// Only the public request fields are accepted; trusted context is separate.
import {coordinates} from './routing-point.mjs';
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const shape=(x,required,optional=[])=>object(x)&&required.every(k=>Object.hasOwn(x,k))&&Object.keys(x).every(k=>required.includes(k)||optional.includes(k));
const text=(x,max)=>typeof x==='string'&&x.length>=1&&x.length<=max;
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const timestamp=x=>{
 if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x)||Number(x.slice(11,13))>23)return false;
 const day=Date.parse(x.slice(0,10)+'T00:00:00Z');
 return Number.isFinite(day)&&new Date(day).toISOString().slice(0,10)===x.slice(0,10)&&Number.isFinite(Date.parse(x));
};
const optional=(x,k,check)=>!Object.hasOwn(x,k)||check(x[k]);
const id=x=>text(x,256);
const nullable=(check)=>x=>x===null||check(x);
function placeChoice(x,defaultKind){
 return shape(x,['kind'])&&x.kind===defaultKind||shape(x,['kind','placeId'])&&x.kind==='selected_place'&&id(x.placeId);
}
function origin(x){
 return placeChoice(x,'last_lodging')||shape(x,['kind','locationConsent','latitude','longitude'])&&x.kind==='current_location'&&x.locationConsent===true&&coordinates(x)!==null;
}
function manual(x){
 return shape(x,['airport','departureAt','zone'],['terminal','bookingItemId'])&&
  typeof x.airport==='string'&&/^[A-Z]{3}$/.test(x.airport)&&timestamp(x.departureAt)&&text(x.zone,120)&&
  optional(x,'terminal',nullable(v=>text(v,80)))&&optional(x,'bookingItemId',nullable(id));
}
function selectedAirport(x){
 return shape(x,['kind','placeId','airport','terminal','confirm'])&&x.kind==='selected_airport'&&id(x.placeId)&&/^[A-Z]{3}$/.test(x.airport)&&typeof x.airport==='string'&&nullable(v=>text(v,80))(x.terminal)&&x.confirm===true;
}
function groundOnly(input){
 if(input.returnKind!=='ground')return true;
 return !['bookingItemId','segmentId','manualDeparture','requestedAirportArrivalAt'].some(k=>Object.hasOwn(input,k))&&input.destination?.kind!=='selected_airport';
}
const checks={
 bookingItemId:id,segmentId:id,manualDeparture:manual,origin,
 destination:x=>placeChoice(x,'home_base')||selectedAirport(x),
 returnKind:x=>['auto','ground'].includes(x),
 mode:x=>['car','taxi','walk','transit'].includes(x),
 requestedAirportArrivalAt:timestamp,requestedLeaveAt:timestamp,
 routeBufferMinutes:integer,carReturnBufferMinutes:integer
};
export function validateReturnPlanRequest(input){
 if(!shape(input,['baseRevision'],Object.keys(checks))||!integer(input.baseRevision)||input.baseRevision===0||
  !Object.entries(checks).every(([key,check])=>optional(input,key,check))||!groundOnly(input)){
  throw Object.assign(new Error('RETURN_INPUT_INVALID'),{code:'RETURN_INPUT_INVALID',status:400});
 }
 return input;
}
