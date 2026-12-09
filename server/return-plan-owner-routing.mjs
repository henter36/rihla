// #383: trusted request-local orchestration; no HTTP or automatic activation.
// Route results come only from the injected routing adapter and are bound
// to the same private trip snapshot before and after asynchronous reads.
import {readReturnRouteObservations} from './return-plan-route-reader.mjs';
import {returnBuffers} from './return-plan-buffers.mjs';
import {coordinates} from './routing-point.mjs';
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
 return {origin,destination:p.destination};
}
function routeEvidence(evidence){
 const {resolvedOrigin,resolvedDestination,defaults,carAvailable,carReturnRequired}=evidence;
 return {resolvedOrigin,resolvedDestination,defaults,carAvailable,carReturnRequired};
}
export async function previewOwnedReturnPlanWithRoutes(store,tripId,request,evidence={},dependencies={}){
 // Copy request-local values once; never read caller-mutated coordinates or
 // accept a route observation supplied by the caller as a provider result.
 const input=structuredClone(request),context=structuredClone(routeEvidence(evidence));
 const initial=store.readReturnPlanRouting(tripId,input,context);
 const endpoints=ready(initial,input,context);
 if(!endpoints||typeof dependencies.route!=='function')return initial.preview;
 const observations=await readReturnRouteObservations({...endpoints,mode:input.mode,carAvailable:context.carAvailable,transitDepartureAt:initial.preview.flight?undefined:input.requestedLeaveAt,now:initial.now},dependencies);
 const latest=store.readReturnPlanRouting(tripId,input,{...context,observations});
 if(latest.fingerprint!==initial.fingerprint)throw fail('RETURN_CONTEXT_STALE',409);
 return latest.preview;
}
