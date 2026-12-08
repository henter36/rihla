// #383: pure return-preview time arithmetic, independent of provider, storage or HTTP.
const MINUTE=60000;
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
function instant(value){
 if(typeof value!=='string'||!timestamp.test(value))return null;
 const date=Date.parse(value.slice(0,10)+'T00:00:00Z');
 if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==value.slice(0,10)||Number(value.slice(11,13))>23)return null;
 const ms=Date.parse(value);
 return Number.isFinite(ms)?ms:null;
}
function minutes(value){
 return Number.isSafeInteger(value)&&value>=0&&Number.isSafeInteger(value*MINUTE)?value*MINUTE:null;
}
function iso(value){
 return Number.isSafeInteger(value)&&Number.isFinite(new Date(value).getTime())?new Date(value).toISOString():null;
}
function routeTiming(leave,travel,now){
 if(!Number.isFinite(now)||leave<=now)return null;
 const leaveAt=iso(leave),estimatedArrivalAt=iso(leave+travel);
 return leaveAt&&estimatedArrivalAt?{leaveAt,estimatedArrivalAt}:null;
}
// The caller must supply resolved airport arrival and buffers explicitly;
// this helper does not choose a carrier policy, route or buffer default.
export function flightReturnTiming({departureAt,airportArrivalAt,routeDurationMinutes,routeBufferMinutes,carReturnBufferMinutes,now}){
 const departure=instant(departureAt),airport=instant(airportArrivalAt);
 const travel=minutes(routeDurationMinutes),routeBuffer=minutes(routeBufferMinutes),carBuffer=minutes(carReturnBufferMinutes);
 if([departure,airport,travel,routeBuffer,carBuffer].includes(null)||airport>=departure)return null;
 const timing=routeTiming(airport-travel-routeBuffer-carBuffer,travel,now);
 return timing?{...timing,recommendedAirportArrivalAt:iso(airport)}:null;
}
// A ground return has an explicit departure selected by the caller; it
// does not acquire an airport deadline or pretend that the traveler flies.
export function groundReturnTiming({leaveAt,routeDurationMinutes,now}){
 const leave=instant(leaveAt),travel=minutes(routeDurationMinutes);
 return leave===null||travel===null?null:routeTiming(leave,travel,now);
}
