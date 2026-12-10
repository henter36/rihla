// #383: internal read-only composition; not an HTTP endpoint.
// Only the service layer may supply owner records and request-local observations.
import {validateReturnPlanRequest} from './return-plan-request.mjs';
import {returnOrigin} from './return-plan-origin.mjs';
import {returnFlightChoice} from './return-plan-flight-choice.mjs';
import {returnDestination} from './return-plan-destination.mjs';
import {returnBuffers} from './return-plan-buffers.mjs';
import {returnRouteOptions} from './return-plan-route-options.mjs';
import {returnPlanConflicts} from './return-plan-conflicts.mjs';
import {localInstant} from './research-transport.mjs';
const notes={ready_estimate:'تقدير للمساعدة؛ لا ضمان للوصول ولا حجز.',needs_departure_details:'يلزم استكمال دليل الإقلاع من التذكرة.',choose_flight:'اختر رحلة العودة.',needs_origin:'يلزم تحديد نقطة الانطلاق.',needs_destination:'يلزم تحديد وجهة العودة.',route_unavailable:'لم يكتمل دليل المسار أو التوقيت.',schedule_conflict:'يتداخل وقت العودة مع البرنامج؛ لم يُغيّر أي موعد.'};
function reply(base,status,extra={}){
 return {...base,...extra,status,note:notes[status]};
}
export function groundDeparture(day,requested){
 if(requested!==undefined)return requested;
 if(day.end===1440){
  const date=new Date(Date.parse(day.date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  return localInstant(date,0,day.zone);
 }
 return localInstant(day.date,day.end,day.zone);
}
function flightState(trip,request,ctx){
 if(request.returnKind==='ground')return {status:'no_flight',flight:null,flightChoices:[]};
 const result=returnFlightChoice(trip,{items:ctx.items,bookingItemId:request.bookingItemId,segmentId:request.segmentId,manualDeparture:request.manualDeparture,now:ctx.now});
 // Existing link review alone must never promote a segment to reviewed
 // departure evidence. The trusted service must verify that exact evidence.
 if(result.flight?.evidence==='linked_user_confirmed'&&ctx.segmentReviewed?.(result.flight)!==true){
  return {...result,status:'needs_departure_details',flight:{...result.flight,evidence:'details_missing'}};
 }
 return result;
}
function assessOptions(trip,options,flight){
 const rows=options.map(option=>({option,conflicts:returnPlanConflicts(trip,{leaveAt:option.leaveAt,occupiedUntil:flight?.departureAt??option.estimatedArrivalAt})}));
 // Prefer a route that does not conflict with any scheduled activity.
 // Among those, later departure leaves more of the day available.
 return rows.sort((a,b)=>a.conflicts.length-b.conflicts.length||Date.parse(b.option.leaveAt)-Date.parse(a.option.leaveAt));
}
function finish(trip,base,options,reserves){
 if(!options.length)return reply(base,'route_unavailable');
 try{
  const rows=assessOptions(trip,options,base.flight),best=rows[0];
  const compatible=rows.filter(r=>!r.conflicts.length).map(r=>r.option);
  const extra={leaveAt:best.option.leaveAt,recommendedAirportArrivalAt:reserves.airportArrivalAt,buffers:reserves.buffers,options:compatible.length?compatible:[best.option],conflicts:best.conflicts};
  return reply(base,best.conflicts.length?'schedule_conflict':'ready_estimate',extra);
 }catch{return reply(base,'route_unavailable')}
}
export function returnPlanPreview(trip,request,ctx={}){
 validateReturnPlanRequest(request);
 if(request.baseRevision!==trip.revision)throw new Error('RETURN_REVISION_CONFLICT');
 const day=trip.days.at(-1);
 if(!day)throw new Error('RETURN_TRIP_INVALID');
 const base={tripId:trip.id,baseRevision:trip.revision,zone:day.zone,origin:null,destination:null,flight:null,flightChoices:[],leaveAt:null,recommendedAirportArrivalAt:null,options:[],buffers:[],conflicts:[],saved:false,providerMutation:false,bookingExecuted:false};
 const selected=flightState(trip,request,ctx);
 Object.assign(base,{flight:selected.flight,flightChoices:selected.flightChoices,zone:selected.flight?.zone??day.zone});
 if(['choose_flight','needs_departure_details'].includes(selected.status))return reply(base,selected.status);
 const origin=returnOrigin(trip,{choice:request.origin,items:ctx.items,saved:ctx.savedPlaces,selected:ctx.resolvedOrigin});
 base.origin=origin?.point??null;
 if(!origin||(!origin.point.placeId&&!origin.location))return reply(base,'needs_origin');
 const destination=returnDestination({flight:base.flight,choice:request.destination,homeBase:ctx.homeBase,resolved:ctx.resolvedDestination});
 base.destination=destination;
 if(!destination?.placeId)return reply(base,'needs_destination');
 const reserves=returnBuffers({flight:base.flight,requestedAirportArrivalAt:request.requestedAirportArrivalAt,routeBufferMinutes:request.routeBufferMinutes,carReturnBufferMinutes:request.carReturnBufferMinutes,defaults:ctx.defaults,carReturnRequired:ctx.carReturnRequired===true&&ctx.carAvailable===true&&(!request.mode||request.mode==='car')});
 if(!reserves)return reply(base,'route_unavailable');
 let leaveAt;
 try{if(!base.flight)leaveAt=groundDeparture(day,request.requestedLeaveAt)}catch{return reply(base,'route_unavailable')}
 const options=returnRouteOptions({observations:ctx.observations,mode:request.mode,flight:base.flight,airportArrivalAt:reserves.airportArrivalAt,leaveAt,zone:base.zone,routeBufferMinutes:reserves.routeBufferMinutes,carReturnBufferMinutes:reserves.carReturnBufferMinutes,carAvailable:ctx.carAvailable,now:ctx.now});
 return finish(trip,base,options,reserves);
}
