// #383: request-local adapter to the existing routing provider.
// No provider calls until both endpoints have been resolved by the service.
// A taxi uses road geometry only; it does not establish availability or fare.
import {computeRoute} from './providers.mjs';
import {waypoint} from './routing-point.mjs';
const modes=['car','taxi','walk','transit'];
function routeInput(origin,destination){
 const fromId=origin?.point?.placeId??undefined,fromPoint=origin?.location;
 const toId=destination?.placeId??undefined;
 if(!waypoint(fromId,fromPoint)||!waypoint(toId))return null;
 return {...(fromPoint?{originPoint:fromPoint}:{originPlaceId:fromId}),destinationPlaceId:toId};
}
function transitTime(value,now){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value))return null;
 const ms=Date.parse(value);
 return Number.isFinite(ms)&&ms>now?value:null;
}
function allowedModes(mode,carAvailable,departureTime){
 return modes.filter(m=>(mode===undefined||m===mode)&&(m!=='car'||carAvailable===true)&&(m!=='transit'||departureTime!==null));
}
// Estimate origin departure from the actual first boarding and access walk.
// The existing timeline validates all subsequent steps and final arrival.
function accessWalkMillis(step){
 if(step.travelMode!=='WALK'||typeof step.staticDuration!=='string'||!/^\d+(?:\.\d+)?s$/.test(step.staticDuration))return null;
 const ms=Number(step.staticDuration.slice(0,-1))*1000;
 return Number.isFinite(ms)&&ms<=86400000?ms:null;
}
function firstBoardingDeparture(step,access,now){
 const at=transitTime(step.transitDetails?.stopDetails?.departureTime,now);
 if(at===null)return null;
 const leave=Math.floor((Date.parse(at)-access)/60000)*60000;
 return leave>now?new Date(leave).toISOString():null;
}
function arrivalRouteDeparture(route,now){
 const steps=(Array.isArray(route?.legs)?route.legs:[]).flatMap(leg=>Array.isArray(leg.steps)?leg.steps:[]);
 if(!steps.length||steps.length>200)return null;
 let access=0;
 for(const step of steps){
  if(step.travelMode==='TRANSIT')return firstBoardingDeparture(step,access,now);
  const ms=accessWalkMillis(step);
  if(ms===null)return null;
  access+=ms;
  if(access>86400000)return null;
 }
 return null;
}
export async function readReturnRouteObservations({origin,destination,mode,carAvailable=false,transitDepartureAt,transitArrivalAt,now}={}, {route=computeRoute,env=process.env,fetcher=fetch}={}){
 if(!Number.isFinite(now))return [];
 const endpoints=routeInput(origin,destination);
 if(!endpoints)return [];
 const departureTime=transitTime(transitDepartureAt,now);
 const arrivalTime=transitDepartureAt===undefined?transitTime(transitArrivalAt,now):null;
 const allowed=allowedModes(mode,carAvailable,departureTime??arrivalTime),reads=new Map();
 const transitSchedule=arrivalTime?{arrivalTime}:{departureTime};
 for(const m of allowed){
  const providerMode=m==='taxi'?'car':m;
  if(reads.has(providerMode))continue;
  const input={...endpoints,mode:providerMode,...(providerMode==='transit'?transitSchedule:{})};
  reads.set(providerMode,Promise.resolve().then(()=>route(input,{env,fetcher})).catch(()=>null));
 }
 const observations=await Promise.all(allowed.map(async m=>{
  const result=await reads.get(m==='taxi'?'car':m);
  if(result?.status!=='provider_response')return null;
  if(m!=='transit')return {mode:m,route:result};
  const leave=arrivalTime?arrivalRouteDeparture(result,now):departureTime;
  return leave?{mode:m,route:result,departureTime:leave}:null;
 }));
 return observations.filter(row=>row!==null);
}
