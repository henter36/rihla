// #383: evaluate request-local route observations. The caller resolves
// endpoints and obtains provider evidence; no network or itinerary mutation here.
import {flightReturnTiming,groundReturnTiming} from './return-plan-timing.mjs';
import {transitTimeline} from './research-transport.mjs';
const MIN=60000;
const modes=['car','taxi','walk','transit'];
const int=x=>Number.isSafeInteger(x)&&x>=0;
const timestamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(x)&&Number.isFinite(Date.parse(x));
function valid(row,now){
 const r=row?.route;
 return modes.includes(row?.mode)&&r?.status==='provider_response'&&typeof r.source==='string'&&r.source.trim().length>0&&r.source.length<=120&&int(r.durationMinutes)&&(r.distanceMeters===null||int(r.distanceMeters))&&timestamp(r.retrievedAt)&&Date.parse(r.retrievedAt)<=now;
}
function transitEvidence(row,zone){
 if(!timestamp(row.departureTime))return null;
 try{
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.departureTime));
  const transit=transitTimeline(row.route,row.departureTime,{date,zone});
  return {transit,durationMinutes:Math.ceil((transit.arrivalMs-Date.parse(row.departureTime))/MIN)};
 }catch{return null}
}
function times(row,ctx,duration){
 if(!ctx.flight)return groundReturnTiming({leaveAt:ctx.leaveAt,routeDurationMinutes:duration,now:ctx.now});
 return flightReturnTiming({departureAt:ctx.flight.departureAt,airportArrivalAt:ctx.airportArrivalAt,routeDurationMinutes:duration,routeBufferMinutes:ctx.routeBufferMinutes,carReturnBufferMinutes:row.mode==='car'?ctx.carReturnBufferMinutes:0,now:ctx.now});
}
function transitTimes(row,ctx,evidence){
 const actual=groundReturnTiming({leaveAt:row.departureTime,routeDurationMinutes:evidence.durationMinutes,now:ctx.now});
 if(!actual)return null;
 if(!ctx.flight)return Date.parse(row.departureTime)===Date.parse(ctx.leaveAt)?actual:null;
 const latest=times(row,ctx,evidence.durationMinutes);
 return latest&&Date.parse(actual.leaveAt)<=Date.parse(latest.leaveAt)?actual:null;
}
function option(row,ctx){
 if(!valid(row,ctx.now)||row.mode==='car'&&ctx.carAvailable!==true)return null;
 const scheduled=row.mode==='transit'?transitEvidence(row,ctx.zone):null;
 if(row.mode==='transit'&&!scheduled)return null;
 const durationMinutes=scheduled?.durationMinutes??row.route.durationMinutes;
 const timing=scheduled?transitTimes(row,ctx,scheduled):times(row,ctx,durationMinutes);
 if(!timing)return null;
 const {leaveAt,estimatedArrivalAt}=timing;
 return {mode:row.mode,durationMinutes,distanceMeters:row.route.distanceMeters,retrievedAt:row.route.retrievedAt,source:row.route.source,leaveAt,estimatedArrivalAt,transit:scheduled?.transit??null};
}
export function returnRouteOptions({observations=[],mode,flight=null,airportArrivalAt,leaveAt,zone,routeBufferMinutes,carReturnBufferMinutes,carAvailable=false,now}={}){
 if(!Number.isFinite(now)||!Array.isArray(observations))return [];
 const ctx={flight,airportArrivalAt,leaveAt,zone,routeBufferMinutes,carReturnBufferMinutes,carAvailable,now};
 return modes.filter(m=>mode===undefined||mode===m).flatMap(m=>{
  const rows=observations.filter(r=>r?.mode===m);
  if(rows.length!==1)return [];
  const result=option(rows[0],ctx);
  return result?[result]:[];
 });
}
