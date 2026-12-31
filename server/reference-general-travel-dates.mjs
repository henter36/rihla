// Local dates are not UTC dates. A date-line exception requires an explicit
// traveler flag; we never infer an airport, zone, minute or overnight flight.
import {localInstant} from './research-transport.mjs';
const DAY=86400000;
export const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function timestamp(v){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(v)||!validDate(v.slice(0,10)))return false;
 return Number.isFinite(Date.parse(v));
}
const dayNumber=value=>Date.parse(value.slice(0,10))/DAY;
function inside(window,first,last){
 return !window||[window.earliest,window.latest].every(at=>dayNumber(at)>=first&&dayNumber(at)<=last);
}
function dateInZone(at,zone){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date(at)).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day;
}
export function travelDatesValid({startDate,endDate},scenario){
 if(!scenario)return true;
 const {arrival,departure,returnArrivalDate,returnArrivalZone,dateLineCrossing}=scenario;
 const first=startDate===null?-Infinity:dayNumber(startDate),last=endDate===null?Infinity:dayNumber(endDate);
 // Local destination arrival/departure dates normally lie within the trip.
 // With explicit date-line crossing, an adjoining local date can be real.
 const edge=dateLineCrossing===true?1:0;
 if(!inside(arrival,first-edge,last+edge)||!inside(departure,first-edge,last+edge))return false;
 if(arrival&&departure&&Date.parse(arrival.earliest)>Date.parse(departure.latest))return false;
 if(returnArrivalDate===undefined)return true;
 const back=dayNumber(returnArrivalDate);
 // An independently supplied return-local date must stay attached to the
 // requested trip; an overnight return may be on the next local date.
 if(back<first-edge||back>last+1+edge)return false;
 if(!departure)return true;
 // Only reject an impossible lower bound. Do not manufacture a local hour
 // from a date or treat an unspecified return zone as the destination zone.
 if(returnArrivalZone)return dateInZone(Date.parse(departure.earliest),returnArrivalZone)<=returnArrivalDate;
 return back>=dayNumber(departure.earliest)-edge;
}

// New dated conversion planning only, not reading or replaying an old
// receipt. The chosen dates are local and their origin zone may be unknown.
// Use the earliest still-possible civil day (UTC-12), not the server's local
// day or an invented departure zone. An active trip remains plannable.
export function conversionPeriodEnded(context,at){
 if(!Number.isSafeInteger(at)||!validDate(context.endDate))throw new Error('REFERENCE_CONVERSION_INVALID');
 const scenario=context.travelerScenario??{},end=dayNumber(context.endDate);
 // Exact traveler return date takes precedence. If absent, reuse the
 // admissible overnight and explicit date-line bounds from travelDatesValid
 // as a conservative refusal threshold, never a proposed travel date.
 const overnightBound=end+1+(scenario.dateLineCrossing===true?1:0);
 const lastReturn=validDate(scenario.returnArrivalDate)?dayNumber(scenario.returnArrivalDate):overnightBound;
 const windows=[scenario.arrival,scenario.departure].filter(Boolean).map(window=>dayNumber(window.latest));
 const last=Math.max(end,lastReturn,...windows);
 return last<Math.floor((at-12*60*60*1000)/DAY);
}

// An appointment with an unresolved zone is not proof of a conflict.
// Compare only explicit instants, including midnight on the next local date.
export function travelAppointmentsValid(appointments,scenario){
 if(!scenario?.arrival&&!scenario?.departure)return true;
 const lower=scenario.arrival?Date.parse(scenario.arrival.earliest):null;
 const upper=scenario.departure?Date.parse(scenario.departure.latest):null;
 return appointments.every(a=>{
  if(a.zone===null)return true;
  const finish=a.start+a.durationMinutes;
  try{
   const start=Date.parse(localInstant(a.date,a.start,a.zone));
   const date=finish===1440?new Date(Date.parse(a.date)+DAY).toISOString().slice(0,10):a.date;
   const end=Date.parse(localInstant(date,finish%1440,a.zone));
   return (lower===null||start>=lower)&&(upper===null||end<=upper);
  }catch{return false}
 });
}
