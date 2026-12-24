// Review V4 model claims without assembling or retiming the program. The
// durable raw response remains the authority for what the model returned.
// These diagnostics are not source verification, a booking, or save approval.
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {referenceGeneralTaskDefinition} from './reference-general-task-definition.mjs';
import {inspectPartialReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {localInstant} from './research-transport.mjs';
import {validDate,timestamp} from './reference-general-travel-dates.mjs';

const DAY=86400000,MINUTE=60000;
const label=v=>typeof v==='string'&&v.trim().length>0;
const issue=(code,subjectId=null)=>({code,subjectId});
const comparable=v=>v?.trim().normalize('NFKC').toLowerCase();
function index(rows,issues,reserved=[]){
 const out=new Map(),seen=new Set(reserved);
 for(const row of rows){
  if(!label(row.id)||seen.has(row.id))issues.push(issue('GENERAL_ID_CONFLICT',row.id));
  else{out.set(row.id,row);seen.add(row.id)}
 }
 return out;
}
function instant(at){
 if(at===null)return null;
 const explicit=typeof at==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(at)?at.slice(0,16)+':00'+at.slice(16):at;
 return timestamp(explicit)?Date.parse(explicit):NaN;
}
function wall(at,zone){
 if(zone===null)return null;
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
  .formatToParts(new Date(at)).map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute+':'+p.second;
}
function zoneValid(zone){
 try{new Intl.DateTimeFormat('en',{timeZone:zone});return label(zone)}catch{return false}
}
function epoch(day,minute){
 const date=minute===1440?new Date(Date.parse(day.date)+DAY).toISOString().slice(0,10):day.date;
 return Date.parse(localInstant(date,minute%1440,day.zone));
}
function inTrip(date,context){
 if(!validDate(date))return false;
 const edge=context.travelerScenario?.dateLineCrossing===true?DAY:0;
 return Date.parse(date)>=Date.parse(context.startDate)-edge&&Date.parse(date)<=Date.parse(context.endDate)+edge;
}
function checkBoundary(boundary,expected,external,role,issues,pending){
 if(boundary.stopId!==expected)issues.push(issue('GENERAL_BOUNDARY_STOP_CONFLICT',role));
 const s=boundary.segment;
 if(s===null){pending.push(issue('GENERAL_BOUNDARY_UNRESOLVED',role));return}
 const from=role==='outbound'?'origin':expected,to=role==='outbound'?expected:'return_city';
 if(external===null||s.role!==role||s.fromStopId!==from||s.toStopId!==to){
  issues.push(issue('GENERAL_BOUNDARY_ENDPOINT_CONFLICT',s.id));
 }
}
function endpointIssues(journey,context,stops,issues,pending){
 const keys=[...stops.keys()],origin=journey.origin,back=journey.returnCity;
 if(!keys.length)issues.push(issue('GENERAL_STOPS_MISSING'));
 if(context.origin===null&&origin!==null||context.origin!==null&&comparable(origin?.city)!==comparable(context.origin)||
  context.originCountry!==null&&origin?.country!==context.originCountry)issues.push(issue('GENERAL_ORIGIN_CONTEXT_CONFLICT'));
 const requestedBack=context.travelerScenario?.returnCity;
 if(requestedBack&&comparable(back?.city)!==comparable(requestedBack))issues.push(issue('GENERAL_RETURN_CONTEXT_CONFLICT'));
 for(const [id,e] of [['origin',origin],['return_city',back]]){
  if(e!==null&&(!label(e.city)||e.zone!==null&&!zoneValid(e.zone)))issues.push(issue('GENERAL_ENDPOINT_INVALID',id));
 }
 checkBoundary(journey.outbound,keys[0],origin,'outbound',issues,pending);
 checkBoundary(journey.return,keys.at(-1),back,'return',issues,pending);
 if(journey.intercity.length!==Math.max(0,keys.length-1)||journey.intercity.some((s,i)=>s.role!=='intercity'||s.fromStopId!==keys[i]||s.toStopId!==keys[i+1])){
  issues.push(issue('GENERAL_INTERCITY_CHAIN_CONFLICT'));
 }
}
function checkEndpointTime(value,at,endpoint,date,segment,issues){
 if(at===null||!Number.isFinite(at))return;
 if(date!==null&&value.slice(0,10)!==date)issues.push(issue('GENERAL_SEGMENT_LOCAL_DATE_CONFLICT',segment.id));
 const local=endpoint?.zone&&zoneValid(endpoint.zone)?wall(at,endpoint.zone):null;
 const precision=value[16]===':'?19:16;
 if(local!==null&&local.slice(0,precision)!==value.slice(0,precision)){
  issues.push(issue('GENERAL_SEGMENT_OFFSET_CONFLICT',segment.id));
 }
}
function segmentBounds(s,context,endpoints,issues,pending){
 const p=instant(s.departAt),a=instant(s.arriveAt),d=s.durationMinutes;
 if(Number.isNaN(p)||Number.isNaN(a)||d!==null&&(!Number.isSafeInteger(d)||d<0)||
  p!==null&&a!==null&&(a<p||d!==null&&a-p!==d*MINUTE)){
  issues.push(issue('GENERAL_SEGMENT_TIME_CONFLICT',s.id));return null;
 }
 const from=endpoints.get(s.fromStopId),to=endpoints.get(s.toStopId);
 const outDate=s.role==='outbound'?context.startDate:from?.departureDate??null;
 const backDate=s.role==='return'?context.travelerScenario?.returnArrivalDate??context.endDate:to?.arrivalDate??null;
 checkEndpointTime(s.departAt,p,from,outDate,s,issues);
 checkEndpointTime(s.arriveAt,a,to,backDate,s,issues);
 if(p===null||a===null||d===null||s.mode===null)pending.push(issue('GENERAL_SEGMENT_TIMING_UNRESOLVED',s.id));
 return {depart:p??(a!==null&&d!==null?a-d*MINUTE:null),arrive:a??(p!==null&&d!==null?p+d*MINUTE:null)};
}
function segmentIssues(journey,context,stops,issues,pending){
 const segments=[journey.outbound.segment,...journey.intercity,journey.return.segment].filter(s=>s!==null);
 index(segments,issues);
 const endpoints=new Map([['origin',journey.origin],['return_city',journey.returnCity],...stops]);
 let last=null;const bounds=new Map();
 for(const s of segments){
  const b=segmentBounds(s,context,endpoints,issues,pending);
  if(!b)continue;
  const known=[b.depart,b.arrive].filter(v=>v!==null);
  if(known.some(v=>last!==null&&v<last))issues.push(issue('GENERAL_SEGMENT_ORDER_CONFLICT',s.id));
  if(known.length)last=Math.max(...known,last??known[0]);
  bounds.set(s.id,b);
 }
 return bounds;
}
function protectedIssues(days,appointments,issues,pending){
 const seen=new Set(),expected=new Map(appointments.map(a=>[a.id,a]));
 for(const day of days)for(const v of day.visits){
  if(v.kind!=='protected'&&v.protectedActivityId===null)continue;
  const a=expected.get(v.protectedActivityId);
  if(!a||seen.has(a.id)||v.kind!=='protected'||day.date!==a.date||
   a.zone!==null&&a.zone!==day.zone||v.title!==a.title||v.place.name!==a.place||v.start!==a.start||v.durationMinutes!==a.durationMinutes){
   issues.push(issue('PROTECTED_CONFLICT',v.id));continue;
  }
  if(a.zone===null)pending.push(issue('GENERAL_PROTECTED_ZONE_UNRESOLVED',v.id));
  seen.add(a.id);
 }
 for(const a of appointments)if(!seen.has(a.id))issues.push(issue('PROTECTED_MISSING',a.id));
}
function lodgingIssues(journey,stops,issues){
 const groups=index(journey.lodging,issues),nights=new Set();
 for(const g of journey.lodging){
  const stop=stops.get(g.stopId),options=index(g.options,issues);
  if(!stop||!g.nights.length||g.chosenOptionId!==null&&!options.has(g.chosenOptionId)){
   issues.push(issue('GENERAL_LODGING_CONFLICT',g.id));continue;
  }
  for(const [i,n] of g.nights.entries()){
   const key=stop.zone+':'+n;
   if(!validDate(n)||n<stop.arrivalDate||n>=stop.departureDate||nights.has(key)||i>0&&Date.parse(n)-Date.parse(g.nights[i-1])!==DAY){
    issues.push(issue('GENERAL_LODGING_NIGHT_CONFLICT',g.id));
   }
   nights.add(key);
  }
 }
 return groups;
}
function coverageIssues(days,journey,context,issues){
 const dates=new Set(days.map(d=>d.date)),pending=new Set();
 for(const date of journey.pendingTravelDates){
  if(!inTrip(date,context)||dates.has(date)||pending.has(date))issues.push(issue('GENERAL_PENDING_DATE_CONFLICT',date));
  pending.add(date);
 }
 // Requested civil dates must be accounted for as local program days OR
 // explicitly identified travel dates. A repeated date across zones is not
 // itself a conflict and must not manufacture an overnight stay.
 for(let at=Date.parse(context.startDate);at<=Date.parse(context.endDate);at+=DAY){
  const date=new Date(at).toISOString().slice(0,10);
  if(!dates.has(date)&&!pending.has(date))issues.push(issue('GENERAL_DATE_COVERAGE_MISSING',date));
 }
}
function overlapsTravel(start,end,intervals){
 return [...intervals.values()].some(b=>{
  if(start!==null&&end!==null&&b.depart!==null&&b.arrive!==null)return start<b.arrive&&b.depart<end;
  if(start!==null&&end!==null){const at=b.depart??b.arrive;return at!==null&&start<at&&at<end}
  if(b.depart!==null&&b.arrive!==null){const at=start??end;return at!==null&&b.depart<at&&at<b.arrive}
  return false;
 });
}
function activityWindow(start,end,subjectId,intervals,arrival,departure,issues){
 if(arrival!==null&&(start??end)!==null&&(start??end)<arrival||
  departure!==null&&(end??start)!==null&&(end??start)>departure||overlapsTravel(start,end,intervals)){
  issues.push(issue('GENERAL_VISIT_TRANSPORT_CONFLICT',subjectId));
 }
}
function dayIssues(days,journey,context,stops,groups,intervals,issues,pending){
 const ids=index(days,issues),bindings=new Map(),seenSubjects=new Set();
 const scenario=context.travelerScenario,first=journey.outbound.segment,last=journey.return.segment;
 const arrival=intervals.get(first?.id)?.arrive??(scenario?.arrival?Date.parse(scenario.arrival.earliest):null);
 const departure=intervals.get(last?.id)?.depart??(scenario?.departure?Date.parse(scenario.departure.latest):null);
 for(const [kind,at,window] of [['arrival',intervals.get(first?.id)?.arrive,scenario?.arrival],['departure',intervals.get(last?.id)?.depart,scenario?.departure]]){
  if(window&&at!=null&&(at<Date.parse(window.earliest)||at>Date.parse(window.latest)))issues.push(issue('GENERAL_TRAVEL_WINDOW_CONFLICT',kind));
 }
 for(const binding of journey.dayBindings){
  const day=ids.get(binding.dayId),stop=stops.get(binding.stopId),group=groups.get(binding.lodgingGroupId);
  if(!day||!stop||bindings.has(binding.dayId)||day.city!==stop.city||day.zone!==stop.zone||
   day.date<stop.arrivalDate||day.date>stop.departureDate||
   binding.lodgingGroupId!==null&&(!group||group.stopId!==stop.id||!group.nights.includes(day.date))){
   issues.push(issue('GENERAL_DAY_BINDING_CONFLICT',binding.dayId));
  }
  bindings.set(binding.dayId,binding);
 }
 let lastEnd=null;
 for(const day of days){
  if(!bindings.has(day.id)||!inTrip(day.date,context))issues.push(issue('GENERAL_DAY_CONTEXT_CONFLICT',day.id));
  for(const row of [...day.visits,...day.legs,...day.preliminaryOptions]){
   if(seenSubjects.has(row.id)||intervals.has(row.id))issues.push(issue('GENERAL_ID_CONFLICT',row.id));
   seenSubjects.add(row.id);
  }
  const findings=inspectPartialReferenceSchedule({days:[day]});
  for(const f of findings)(f.code==='LEG_MISSING'?pending:issues).push(f);
  if(findings.some(f=>f.code==='DAY_TIME_REPRESENTATION_REVIEW'))continue;
  try{
   const start=epoch(day,day.start),end=epoch(day,day.end);
   if(lastEnd!==null&&start<lastEnd)issues.push(issue('GENERAL_DAY_ABSOLUTE_ORDER_CONFLICT',day.id));
   lastEnd=end;
   for(const visit of day.visits)activityWindow(epoch(day,visit.start),epoch(day,visit.start+visit.durationMinutes),visit.id,intervals,arrival,departure,issues);
   for(const leg of day.legs)activityWindow(instant(leg.departAt),instant(leg.arriveAt),leg.id,intervals,arrival,departure,issues);
  }catch{issues.push(issue('GENERAL_DAY_LOCAL_TIME_CONFLICT',day.id))}
 }
}
export function reviewGeneralJourneyResponse(snapshot,raw){
 const definition=referenceGeneralTaskDefinition();
 const value=readVersionedPlanTaskValue({identity:snapshot.taskIdentity,raw},definition);
 if(value.result==='needs_input'){
  if(value.journey!==null||value.days.length!==0||!label(value.question?.question))throw new Error('GENERAL_MODEL_RESPONSE_INVALID');
  return {status:'needs_input',question:value.question,issues:[],pending:[],canSave:false};
 }
 if(value.question!==null||value.journey===null||!value.days.length)throw new Error('GENERAL_MODEL_RESPONSE_INVALID');
 const context=JSON.parse(snapshot.requestBody.input),journey=value.journey,issues=[],pending=[];
 const stops=index(journey.stops,issues,['origin','return_city']);
 for(const stop of stops.values()){
  if(!label(stop.city)||!zoneValid(stop.zone)||!inTrip(stop.arrivalDate,context)||!inTrip(stop.departureDate,context)||stop.arrivalDate>stop.departureDate){
   issues.push(issue('GENERAL_STOP_CONTEXT_CONFLICT',stop.id));
  }
 }
 endpointIssues(journey,context,stops,issues,pending);
 const intervals=segmentIssues(journey,context,stops,issues,pending),groups=lodgingIssues(journey,stops,issues);
 coverageIssues(value.days,journey,context,issues);
 dayIssues(value.days,journey,context,stops,groups,intervals,issues,pending);
 protectedIssues(value.days,context.ownedAppointments,issues,pending);
 // A conditional calendar is not a saved trip. Return claims unchanged,
 // explicitly identified as unverified, even when issues require review.
 return {status:issues.length?'review_needed':'conditional',claims:value,issues,pending,canSave:false};
}
