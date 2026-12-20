// #598: semantic diagnostics for shape-checked dated_destination snapshots.
// The coordinator must independently resolve owner context and identity.
// No repair, authorization, generation, booking, persistence or HTTP wiring.
import {isDeepStrictEqual} from 'node:util';
import {inspectUnifiedRequest} from './unified-trip-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';

const DAY=86400000;
const issue=(code,field)=>({code,field});
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&
 Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const label=v=>typeof v==='string'&&v.trim().length>0;
const fail=()=>Object.assign(new Error('DATED_DESTINATION_CONTEXT_REQUIRED'),{code:'DATED_DESTINATION_CONTEXT_REQUIRED'});
const prefix='journey.';
function index(rows,field,issues,reserved=[]){
 const result=new Map(),seen=new Set(reserved);
 for(const row of rows){
  if(!label(row.id)||seen.has(row.id)){issues.push(issue('DATED_DESTINATION_ID_INVALID',field));continue}
  seen.add(row.id);result.set(row.id,row);
 }
 return result;
}
function identityIssues(snapshot,request,identity){
 const issues=inspectUnifiedRequest(request);
 if(request.intent!=='plan'||!date(request.timing.startDate)||!date(request.timing.endDate)||
  request.context.origin.value!==null&&request.context.returnCity.value!==null){
  issues.push(issue('DATED_DESTINATION_REQUEST_MISMATCH','request'));
 }
 if(snapshot.requestId!==request.requestId||snapshot.draftId!==identity.draftId||
  snapshot.tripId!==identity.tripId||snapshot.revision!==identity.revision||snapshot.status!==identity.status||
  request.draftId!==null&&request.draftId!==identity.draftId||
  request.tripId!==null&&request.tripId!==identity.tripId){
  issues.push(issue('DATED_DESTINATION_IDENTITY_MISMATCH','identity'));
 }
 if(!isDeepStrictEqual(snapshot.context,request.context)||!isDeepStrictEqual(snapshot.timing,request.timing)){
  issues.push(issue('DATED_DESTINATION_CONTEXT_MISMATCH','context'));
 }
 if(snapshot.kind!=='dated_destination'||snapshot.readiness!=='conditional'||snapshot.bookingExecuted!==false||
  snapshot.journey.version!==1||snapshot.journey.estimatedTotalCost!==null){
  issues.push(issue('DATED_DESTINATION_CLAIM_INVALID','journey'));
 }
 return issues;
}
function stopIndex(journey,timing,issues){
 const stops=index(journey.stops,prefix+'stops',issues,['origin','return_city']);
 if(!stops.size){issues.push(issue('DATED_DESTINATION_STOP_MISSING',prefix+'stops'))}
 for(const stop of stops.values()){
  if(!date(stop.arrivalDate)||!date(stop.departureDate)||stop.arrivalDate>stop.departureDate||
   stop.arrivalDate<timing.startDate||stop.departureDate>timing.endDate){
   issues.push(issue('DATED_DESTINATION_STOP_DATES_INVALID',prefix+'stops'));
  }
 }
 return stops;
}
function matchesEdge(segment,role,from,to){
 return segment!=null&&segment.role===role&&segment.fromStopId===from&&segment.toStopId===to;
}
function boundaryIssues(boundary,city,stop,role,issues){
 const field=prefix+role;
 if(boundary.stopId!==stop){issues.push(issue('DATED_DESTINATION_BOUNDARY_STOP_MISMATCH',field))}
 if(boundary.status==='unresolved'&&boundary.segment===null){return}
 if(city===null||boundary.status!=='segment_available'||!matchesEdge(boundary.segment,role,
  role==='outbound'?'origin':stop,role==='outbound'?stop:'return_city')){
  issues.push(issue('DATED_DESTINATION_BOUNDARY_SEGMENT_INVALID',field));
 }
}
function transportIssues(journey,stops,context,issues){
 const ids=[...stops.keys()];
 boundaryIssues(journey.outbound,context.origin.value,ids[0],'outbound',issues);
 boundaryIssues(journey.return,context.returnCity.value,ids.at(-1),'return',issues);
 if(journey.intercity.length!==Math.max(0,ids.length-1)||journey.intercity.some((s,i)=>
  !matchesEdge(s,'intercity',ids[i],ids[i+1]))){
  issues.push(issue('DATED_DESTINATION_INTERCITY_CHAIN_MISMATCH',prefix+'intercity'));
 }
 const segments=[journey.outbound.segment,...journey.intercity,journey.return.segment].filter(s=>s!==null);
 const transport=index(segments,prefix+'transport',issues);
 for(const day of journey.referencePlan.days){
  if(day.legs.some(leg=>transport.has(leg.id))){
   issues.push(issue('DATED_DESTINATION_TRANSPORT_REUSED',prefix+'referencePlan.days'));
  }
 }
 return segments;
}
function coverageIssues(journey,timing,issues){
 const days=journey.referencePlan.days,dates=days.map(d=>d.date),pending=journey.pendingTravelDates;
 if(!date(timing.startDate)||!date(timing.endDate)){return}
 const all=[...dates,...pending].sort((a,b)=>a.localeCompare(b));
 const first=Date.parse(timing.startDate),count=(Date.parse(timing.endDate)-first)/DAY+1;
 // Compare supplied dates, not a generated calendar of unbounded length.
 if(!dates.length||all.length!==count||all.some((d,i)=>!date(d)||Date.parse(d)!==first+i*DAY)||
  dates.some((d,i)=>i>0&&d<=dates[i-1])){
  issues.push(issue('DATED_DESTINATION_DATE_COVERAGE',prefix+'referencePlan.days'));
 }
 for(const d of pending){
  const before=d<dates[0]&&journey.outbound.status==='unresolved';
  const after=d>dates.at(-1)&&journey.return.status==='unresolved';
  if(!before&&!after){issues.push(issue('DATED_DESTINATION_PENDING_DATE_INVALID',prefix+'pendingTravelDates'))}
 }
}
function lodgingIndex(journey,stops,issues){
 const groups=index(journey.lodging,prefix+'lodging',issues),nights=new Map();
 for(const group of journey.lodging){
  const stop=stops.get(group.stopId);
  if(!group.nights.length||group.nights.some((n,i)=>!date(n)||!stop||
   n<stop.arrivalDate||n>=stop.departureDate||i>0&&Date.parse(n)-Date.parse(group.nights[i-1])!==DAY)){
   issues.push(issue('DATED_DESTINATION_LODGING_NIGHTS_INVALID',prefix+'lodging'));
  }
  for(const night of group.nights){
   if(nights.has(night)){issues.push(issue('DATED_DESTINATION_LODGING_NIGHT_DUPLICATE',prefix+'lodging'))}
   nights.set(night,group);
  }
  const options=index(group.options,prefix+'lodging.options',issues);
  if(group.chosenOptionId!==null&&!options.has(group.chosenOptionId)){
   issues.push(issue('DATED_DESTINATION_LODGING_SELECTION_INVALID',prefix+'lodging.chosenOptionId'));
  }
 }
 return {groups,nights};
}
function dayMatches(day,stop){
 return day&&stop&&day.city===stop.city&&day.zone===stop.zone&&day.date>=stop.arrivalDate&&day.date<=stop.departureDate;
}
function bindingIssues(journey,stops,{groups,nights},issues){
 const field=prefix+'dayBindings',days=index(journey.referencePlan.days,prefix+'referencePlan.days',issues),seen=new Set();
 for(const binding of journey.dayBindings){
  const day=days.get(binding.dayId),stop=stops.get(binding.stopId);
  if(seen.has(binding.dayId)||!dayMatches(day,stop)){issues.push(issue('DATED_DESTINATION_DAY_BINDING_INVALID',field))}
  seen.add(binding.dayId);
  const group=groups.get(binding.lodgingGroupId),night=nights.get(day?.date);
  if(binding.lodgingGroupId!==null&&(!group||group!==night||group.stopId!==binding.stopId)||
   binding.lodgingGroupId===null&&night?.stopId===binding.stopId){
   issues.push(issue('DATED_DESTINATION_DAY_LODGING_MISMATCH',field));
  }
 }
 if([...days.keys()].some(id=>!seen.has(id))){issues.push(issue('DATED_DESTINATION_DAY_BINDING_MISSING',field))}
}
function bookingClaim(row){
 return row.protectedBookingId!==null||row.bookingStatus==='confirmed_from_evidence'||row.origin==='email_booking';
}
function bookingIssues(journey,segments,context){
 // The appointment resolver cannot attest to a transport or hotel booking.
 // Retain these candidates for focused review until the booking resolver is wired.
 if(context.protectedBookingRefs.length||segments.some(row=>bookingClaim(row))||
  journey.lodging.some(g=>g.selection==='protected'||g.options.some(row=>bookingClaim(row)))){
  return [issue('DATED_DESTINATION_PROTECTED_BOOKING_REVIEW','context.protectedBookingRefs')];
 }
 return [];
}
function protectedIssues(journey,refs,ownedAppointments){
 const expected=new Set(refs),provided=new Set(ownedAppointments.map(a=>a.ref));
 if(expected.size!==refs.length||provided.size!==ownedAppointments.length||
  expected.size!==provided.size||[...expected].some(ref=>!provided.has(ref))){
  return [issue('DATED_DESTINATION_PROTECTED_CONTEXT_MISMATCH','context.fixedAppointmentRefs')];
 }
 return inspectReferenceProtected(journey.referencePlan,ownedAppointments);
}
export function inspectDatedDestinationSnapshot(snapshot,{request,identity,ownedAppointments}={}){
 if(!request||!identity||!label(identity.draftId)||!label(identity.tripId)||
  !Number.isSafeInteger(identity.revision)||identity.revision<1||
  !['preview','saved'].includes(identity.status)||!Array.isArray(ownedAppointments)){throw fail()}
 const issues=identityIssues(snapshot,request,identity),journey=snapshot.journey;
 const stops=stopIndex(journey,request.timing,issues);
 const segments=transportIssues(journey,stops,request.context,issues);
 coverageIssues(journey,request.timing,issues);
 bindingIssues(journey,stops,lodgingIndex(journey,stops,issues),issues);
 issues.push(...protectedIssues(journey,request.context.fixedAppointmentRefs,ownedAppointments));
 issues.push(...bookingIssues(journey,segments,request.context));
 return issues;
}
