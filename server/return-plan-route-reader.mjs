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
export async function readReturnRouteObservations({origin,destination,mode,carAvailable=false,transitDepartureAt,now}={}, {route=computeRoute,env=process.env,fetcher=fetch}={}){
 if(!Number.isFinite(now))return [];
 const endpoints=routeInput(origin,destination);
 if(!endpoints)return [];
 const departureTime=transitTime(transitDepartureAt,now);
 const allowed=allowedModes(mode,carAvailable,departureTime),reads=new Map();
 for(const m of allowed){
  const providerMode=m==='taxi'?'car':m;
  if(reads.has(providerMode))continue;
  const input={...endpoints,mode:providerMode,...(providerMode==='transit'?{departureTime}:{})};
  reads.set(providerMode,Promise.resolve().then(()=>route(input,{env,fetcher})).catch(()=>null));
 }
 const observations=await Promise.all(allowed.map(async m=>{
  const result=await reads.get(m==='taxi'?'car':m);
  if(result?.status!=='provider_response')return null;
  return {mode:m,route:result,...(m==='transit'?{departureTime}:{})};
 }));
 return observations.filter(row=>row!==null);
}
