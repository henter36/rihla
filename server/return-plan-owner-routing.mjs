// #383: trusted request-local orchestration; no HTTP or automatic activation.
// Route results come only from the injected routing adapter and are bound
// to the same private trip snapshot before and after asynchronous reads.
import {readReturnRouteObservations} from './return-plan-route-reader.mjs';
import {returnBuffers} from './return-plan-buffers.mjs';
import {coordinates} from './routing-point.mjs';
import {resolveSelectedReturnAirport} from './return-selected-airport.mjs';
import {resolveReturnAirport} from './return-airport-identity.mjs';
const fail=(code,status)=>Object.assign(new Error(code),{code,status});
function routeOrigin(preview,request){
 if(preview.origin?.placeId)return {point:preview.origin};
 if(preview.origin?.source==='current_location'&&request.origin?.locationConsent===true){
  const location=coordinates(request.origin);
  if(location)return {point:preview.origin,location};
 }
 return null;
}
function ready(snapshot,request,evidence){
 const p=snapshot.preview,origin=routeOrigin(p,request);
 if(p.status!=='route_unavailable'||!origin||!p.destination?.placeId)return null;
 const reserves=returnBuffers({flight:p.flight,requestedAirportArrivalAt:request.requestedAirportArrivalAt,routeBufferMinutes:request.routeBufferMinutes,carReturnBufferMinutes:request.carReturnBufferMinutes,defaults:evidence.defaults,carReturnRequired:evidence.carReturnRequired===true&&evidence.carAvailable===true&&(!request.mode||request.mode==='car')});
 if(!reserves)return null;
 return {origin,destination:p.destination,airportArrivalAt:reserves.airportArrivalAt,routeBufferMinutes:reserves.routeBufferMinutes};
}
function routeEvidence(evidence){
 const {resolvedOrigin,resolvedDestination,defaults,carAvailable,carReturnRequired}=evidence;
 return {resolvedOrigin,resolvedDestination,defaults,carAvailable,carReturnRequired};
}
function currentSnapshot(store,tripId,input,context,fingerprint){
 const latest=store.readReturnPlanRouting(tripId,input,context);
 if(latest.fingerprint!==fingerprint)throw fail('RETURN_CONTEXT_STALE',409);
 return latest;
}
async function resolvePlace(choice,lookup){
 if(choice?.kind!=='selected_place'||typeof lookup!=='function')return null;
 let row;
 try{row=await lookup({placeId:choice.placeId})}catch{return null}
 return row!=null&&row.placeId===choice.placeId&&typeof row.label==='string'&&row.label.trim()&&row.label.length<=300?row:null;
}
async function resolveHome(home,lookup){
 if(!home?.city||typeof lookup!=='function')return null;
 let row;
 try{row=await lookup({city:home.city,country:home.country??null})}catch{return null}
 return row!=null&&row.city===home.city&&(!home.country||row.country===home.country)?row:null;
}
async function locationContext(store,tripId,input,context,initial,dependencies){
 if(initial.preview.status==='needs_origin'&&input.origin?.kind==='selected_place'){
  context.resolvedOrigin=await resolvePlace(input.origin,dependencies.lookupPlace);
  return currentSnapshot(store,tripId,input,context,initial.fingerprint);
 }
 return initial;
}
async function groundContext(store,tripId,input,context,initial,dependencies){
 if(initial.preview.status!=='needs_destination'||initial.preview.flight)return initial;
 const choice=input.destination??{kind:'home_base'};
 context.resolvedDestination=choice.kind==='home_base'?await resolveHome(initial.homeBase,dependencies.lookupHomeBase):await resolvePlace(choice,dependencies.lookupPlace);
 return currentSnapshot(store,tripId,input,context,initial.fingerprint);
}
async function airportContext(store,tripId,input,context,initial,dependencies){
 if(initial.preview.status!=='needs_destination'||!initial.preview.flight)return initial;
 const explicit=input.destination?.kind==='selected_airport';
 if(!explicit&&typeof dependencies.lookupAirport!=='function')return initial;
 const destination=explicit?await resolveSelectedReturnAirport(initial.preview.flight,input.destination,dependencies):await resolveReturnAirport(initial.preview.flight,dependencies);
 context.resolvedDestination=destination;
 return currentSnapshot(store,tripId,input,context,initial.fingerprint);
}
// A flight departure deadline cannot be sent as a transit departure time.
// Use the traveler's explicit requested leave time only if it is before
// the airport arrival deadline. The transit evaluator still checks arrival.
function transitDeparture(input,initial,endpoints){
 const value=input.requestedLeaveAt;
 if(!initial.preview.flight)return value??initial.groundLeaveAt??undefined;
 if(typeof value!=='string'||Date.parse(value)>=Date.parse(endpoints.airportArrivalAt))return undefined;
 return value;
}
// Query an arrival-based route with the reserve subtracted. Do not
// silently override an explicit, even invalid, traveler departure.
function transitArrival(input,initial,endpoints){
 if(!initial.preview.flight||input.requestedLeaveAt!==undefined)return undefined;
 const at=Date.parse(endpoints.airportArrivalAt)-endpoints.routeBufferMinutes*60000;
 if(!Number.isFinite(at)||at<=initial.now)return undefined;
 return new Date(at).toISOString();
}
export async function previewOwnedReturnPlanWithRoutes(store,tripId,request,evidence={},dependencies={}){
 // Copy request-local values once; never read caller-mutated coordinates or
 // accept a route observation supplied by the caller as a provider result.
 const input=structuredClone(request),context=structuredClone(routeEvidence(evidence));
 const snapshot=store.readReturnPlanRouting(tripId,input,context);
 const located=await locationContext(store,tripId,input,context,snapshot,dependencies);
 const ground=await groundContext(store,tripId,input,context,located,dependencies);
 const initial=await airportContext(store,tripId,input,context,ground,dependencies);
 const endpoints=ready(initial,input,context);
 if(!endpoints||typeof dependencies.route!=='function')return initial.preview;
 const observations=await readReturnRouteObservations({...endpoints,mode:input.mode,carAvailable:context.carAvailable,transitDepartureAt:transitDeparture(input,initial,endpoints),transitArrivalAt:transitArrival(input,initial,endpoints),now:initial.now},dependencies);
 const latest=currentSnapshot(store,tripId,input,{...context,observations},initial.fingerprint);
 return latest.preview;
}
