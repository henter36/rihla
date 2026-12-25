// Review V4 model claims without assembling or retiming the program. The
// durable raw response remains the authority for what the model returned.
// These diagnostics are not source verification, a booking, or save approval.
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {referenceGeneralTaskDefinition} from './reference-general-task-definition.mjs';
import {inspectPartialReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {normalizeWholeReferenceEndpoints} from './reference-whole-endpoint-aliases.mjs';
import {wholeDailyBindingContext,wholeExcursionValidations} from './reference-whole-journey-diagnostics.mjs';
import {localInstant} from './research-transport.mjs';
import {validDate,timestamp} from './reference-general-travel-dates.mjs';
import {generalJourneyTopology} from './reference-general-topology.mjs';
import {oneWayTransferDay} from './reference-general-transfer-day.mjs';
import {generalDateProposalContext} from './reference-general-date-proposal.mjs';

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
 return timestamp(explicit)?Date.parse(explicit):Number.NaN;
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
function originContextConflict(origin,context){
 return context.origin===null&&origin!==null||context.origin!==null&&comparable(origin?.city)!==comparable(context.origin)||
  context.originCountry!==null&&origin?.country!==context.originCountry;
}
function returnContextConflict(back,context){
 const requestedBack=context.travelerScenario?.returnCity;
 // The model interprets free text; don't require a structured field if a
 // referenced city was already supplied. A new external city with no input
 // basis is not proof of return intent, and must not replace a null.
 const namedReturn=back!==null&&(comparable(back.city)===comparable(context.origin)||
  [context.destination,context.travelerScenario?.preferences].some(text=>label(back.city)&&comparable(text)?.includes(comparable(back.city))));
 return requestedBack&&comparable(back?.city)!==comparable(requestedBack)||
  !requestedBack&&back!==null&&!namedReturn;
}
function checkExternalEndpoints(origin,back,issues){
 for(const [id,e] of [['origin',origin],['return_city',back]]){
  if(e!==null&&(!label(e.city)||e.zone!==null&&!zoneValid(e.zone)))issues.push(issue('GENERAL_ENDPOINT_INVALID',id));
 }
}
function endpointIssues(journey,context,stops,topology,issues,pending){
 const keys=[...stops.keys()],origin=journey.origin,back=journey.returnCity;
 if(!keys.length)issues.push(issue('GENERAL_STOPS_MISSING'));
 if(originContextConflict(origin,context))issues.push(issue('GENERAL_ORIGIN_CONTEXT_CONFLICT'));
 if(returnContextConflict(back,context))issues.push(issue('GENERAL_RETURN_CONTEXT_CONFLICT'));
 checkExternalEndpoints(origin,back,issues);
 checkBoundary(journey.outbound,keys[0],origin,'outbound',issues,pending);
 checkBoundary(journey.return,topology.lastStopId,back,'return',issues,pending);
 if(!topology.valid)issues.push(issue('GENERAL_INTERCITY_CHAIN_CONFLICT'));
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
// An explicit traveler return date wins. Otherwise a known arrival on
// the next local date is admissible only with the date-line flag. Never
// extend the requested destination stay or invent an arrival hour.
function returnLocalDate(context,arrival){
 const scenario=context.travelerScenario,provided=scenario?.returnArrivalDate;
 if(provided!==undefined)return provided;
 const date=typeof arrival==='string'?arrival.slice(0,10):null;
 if(scenario?.dateLineCrossing===true&&Number.isFinite(instant(arrival))&&
  Date.parse(date)===Date.parse(context.endDate)+DAY)return date;
 return context.endDate;
}
function segmentBounds(s,context,endpoints,tripDate,issues,pending){
 const p=instant(s.departAt),a=instant(s.arriveAt),d=s.durationMinutes;
 if(Number.isNaN(p)||Number.isNaN(a)||d!==null&&(!Number.isSafeInteger(d)||d<0)||
  p!==null&&a!==null&&(a<p||d!==null&&a-p!==d*MINUTE)){
  issues.push(issue('GENERAL_SEGMENT_TIME_CONFLICT',s.id));return null;
 }
 const from=endpoints.get(s.fromStopId),to=endpoints.get(s.toStopId);
 const outDate=s.role==='outbound'?context.startDate:tripDate??from?.departureDate??null;
 const backDate=s.role==='return'?returnLocalDate(context,s.arriveAt):tripDate??to?.arrivalDate??null;
 checkEndpointTime(s.departAt,p,from,outDate,s,issues);
 checkEndpointTime(s.arriveAt,a,to,backDate,s,issues);
 if(p===null||a===null||d===null||s.mode===null)pending.push(issue('GENERAL_SEGMENT_TIMING_UNRESOLVED',s.id));
 return {depart:p??(a!==null&&d!==null?a-d*MINUTE:null),arrive:a??(p!==null&&d!==null?p+d*MINUTE:null)};
}
function segmentIssues(journey,context,stops,trips,issues,pending){
 const segments=[journey.outbound.segment,...journey.intercity,journey.return.segment].filter(s=>s!==null);
 index(segments,issues);
 const endpoints=new Map([['origin',journey.origin],['return_city',journey.returnCity],...stops]);
 let last=null;const bounds=new Map(),excursionDates=new Map(trips.flatMap(t=>t.segments.map(s=>[s.id,t.day.date])));
 for(const s of segments){
  const b=segmentBounds(s,context,endpoints,excursionDates.get(s.id)??null,issues,pending);
  if(!b)continue;
  const known=[b.depart,b.arrive].filter(v=>v!==null);
  if(known.some(v=>last!==null&&v<last))issues.push(issue('GENERAL_SEGMENT_ORDER_CONFLICT',s.id));
  if(known.length)last=Math.max(...known,last??known[0]);
  bounds.set(s.id,b);
 }
 return bounds;
}
function protectedVisitConflict(v,day,a,seen){
 return !a||seen.has(a.id)||v.kind!=='protected'||day.date!==a.date||
  a.zone!==null&&a.zone!==day.zone||v.title!==a.title||v.place.name!==a.place||v.start!==a.start||v.durationMinutes!==a.durationMinutes;
}
function checkProtectedDay(day,expected,seen,issues,pending){
 for(const v of day.visits){
  if(v.kind!=='protected'&&v.protectedActivityId===null)continue;
  const a=expected.get(v.protectedActivityId);
  if(protectedVisitConflict(v,day,a,seen)){
   issues.push(issue('PROTECTED_CONFLICT',v.id));continue;
  }
  if(a.zone===null)pending.push(issue('GENERAL_PROTECTED_ZONE_UNRESOLVED',v.id));
  seen.add(a.id);
 }
}
function protectedIssues(days,appointments,issues,pending){
 const seen=new Set(),expected=new Map(appointments.map(a=>[a.id,a]));
 for(const day of days)checkProtectedDay(day,expected,seen,issues,pending);
 for(const a of appointments)if(!seen.has(a.id))issues.push(issue('PROTECTED_MISSING',a.id));
}
function lodgingIssues(journey,stops,issues,pending){
 const groups=index(journey.lodging,issues),nights=new Set();
 for(const g of journey.lodging){
  const stop=stops.get(g.stopId),options=index(g.options,issues);
  if(!stop||!g.nights.length||g.chosenOptionId!==null&&!options.has(g.chosenOptionId)){
   issues.push(issue('GENERAL_LODGING_CONFLICT',g.id));continue;
  }
  if(g.chosenOptionId===null)pending.push(issue('GENERAL_LODGING_SELECTION_UNKNOWN',g.id));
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
function coverageIssues(days,journey,context,issues,pending){
 const dates=new Set(days.map(d=>d.date)),travelDates=new Set();
 for(const date of journey.pendingTravelDates){
  if(!inTrip(date,context)||dates.has(date)||travelDates.has(date))issues.push(issue('GENERAL_PENDING_DATE_CONFLICT',date));
  travelDates.add(date);
 }
 // A missing requested date is incomplete information, not a contradiction.
 // Retain the omission as a pending diagnostic without manufacturing a day.
 // Protected appointments are checked independently, including missing ones.
 for(let at=Date.parse(context.startDate);at<=Date.parse(context.endDate);at+=DAY){
  const date=new Date(at).toISOString().slice(0,10);
  if(!dates.has(date)&&!travelDates.has(date))pending.push(issue('GENERAL_DATE_COVERAGE_MISSING',date));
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
function knownBound(left,right,operation){
 if(left==null)return right??null;
 return right==null?left:operation(left,right);
}
function excursionStay(window,trip,intervals){
 const [out,back]=trip.segments.map(s=>intervals.get(s.id));
 return {start:knownBound(window.start,out?.arrive??out?.depart,Math.max),
  end:knownBound(window.end,back?.depart??back?.arrive,Math.min)};
}
function dayStayWindows(journey,intervals,trips,excursions,arrival,departure){
 const starts=new Map(),ends=new Map();
 const excursionIds=new Set(trips.flatMap(t=>t.segments.map(s=>s.id))),byDay=new Map(trips.map(t=>[t.day.id,t]));
 for(const segment of journey.travelSegments){
  if(excursionIds.has(segment.id))continue;
  const b=intervals.get(segment.id);
  if(b){starts.set(segment.toStopId,b.arrive??b.depart);ends.set(segment.fromStopId,b.depart??b.arrive)}
 }
 const windows=new Map();
 for(const binding of journey.dayBindings){
  const trip=byDay.get(binding.dayId),home=trip?.base.id??binding.stopId;
  const start=starts.get(home),end=ends.get(home),back=binding.stopId==='return_city';
  const window={start:start??(back?null:arrival),end:end??(back?null:departure)};
  // A local-only away-city program must lie between the known outward
  // arrival and return departure. A proven full path instead contains
  // those same main segments as validation-only edges.
  windows.set(binding.dayId,trip&&!excursions.has(binding.dayId)?excursionStay(window,trip,intervals):window);
 }
 return windows;
}
function travelWindowBounds(journey,context,intervals,issues){
 const scenario=context.travelerScenario,first=journey.outbound.segment,last=journey.return.segment;
 const arrival=intervals.get(first?.id)?.arrive??(scenario?.arrival?Date.parse(scenario.arrival.earliest):null);
 const departure=intervals.get(last?.id)?.depart??(scenario?.departure?Date.parse(scenario.departure.latest):null);
 for(const [kind,at,window] of [['arrival',intervals.get(first?.id)?.arrive,scenario?.arrival],['departure',intervals.get(last?.id)?.depart,scenario?.departure]]){
  if(window&&at!=null&&(at<Date.parse(window.earliest)||at>Date.parse(window.latest)))issues.push(issue('GENERAL_TRAVEL_WINDOW_CONFLICT',kind));
 }
 return {arrival,departure};
}
function dayStopConflict(day,stop,duplicate){
 return !day||!stop||duplicate||day.city!==stop.city||day.zone!==stop.zone||
  day.date<stop.arrivalDate||day.date>stop.departureDate;
}
function lodgingBindingConflict(binding,group,home,day,checkout){
 return binding.lodgingGroupId!==null&&(!group||group.stopId!==home?.id||!group.nights.includes(day.date)&&!checkout.has(binding));
}
function checkUnboundNight(day,home,binding,groups,issues,pending){
 if(day&&home&&binding.lodgingGroupId===null){
  if([...groups.values()].some(g=>g.stopId===home.id&&g.nights.includes(day.date)))issues.push(issue('GENERAL_DAY_BINDING_CONFLICT',day.id));
  else if(day.date<home.departureDate)pending.push(issue('GENERAL_LODGING_NIGHT_UNKNOWN',day.id));
 }
}
function dayBindingIssues(journey,context,ids,stops,groups,daily,issues,pending){
 const bindings=new Map(),{trips,checkout}=daily,last=journey.return.segment;
 const homes=new Map(trips.map(t=>[t.day.id,t.base]));
 const returnDate=returnLocalDate(context,last?.arriveAt??null);
 const returnStop=journey.returnCity===null?null:{...journey.returnCity,id:'return_city',arrivalDate:returnDate,departureDate:returnDate};
 for(const binding of journey.dayBindings){
  const day=ids.get(binding.dayId),back=binding.stopId==='return_city';
  const stop=back?returnStop:stops.get(binding.stopId),group=groups.get(binding.lodgingGroupId);
  const home=homes.get(binding.dayId)??stop;
  if(dayStopConflict(day,stop,bindings.has(binding.dayId))||back&&(!last||binding.lodgingGroupId!==null)||
   lodgingBindingConflict(binding,group,home,day,checkout)){
   issues.push(issue('GENERAL_DAY_BINDING_CONFLICT',binding.dayId));
  }
  checkUnboundNight(day,home,binding,groups,issues,pending);
  bindings.set(binding.dayId,binding);
 }
 return bindings;
}
function daySubjectIssues(day,seenSubjects,intervals,issues){
 for(const row of [...day.visits,...day.legs,...day.preliminaryOptions]){
  if(seenSubjects.has(row.id)||intervals.has(row.id))issues.push(issue('GENERAL_ID_CONFLICT',row.id));
  seenSubjects.add(row.id);
 }
}
function transferScheduleFindings(transfer,daily,windows){
 const before=inspectPartialReferenceSchedule({days:[transfer.before]},null,new Map([[transfer.before.id,transfer.originWindow]]));
 const after=inspectPartialReferenceSchedule({days:[transfer.after]},daily.hotels,windows,{chainHotels:daily.chains});
 return [...before,...after];
}
function dayScheduleFindings(day,daily,excursion,windows,issues,pending,transfer){
 const {trips,hotels,chains}=daily;
 const scheduleDay=excursion?.day.id===day.id?excursion.day:day;
 const eligible=chains.get(day.id);
 if(scheduleDay!==day)for(const anchor of excursion.anchors)eligible.add(anchor);
 const findings=transfer?transferScheduleFindings(transfer,daily,windows):inspectPartialReferenceSchedule({days:[scheduleDay]},hotels,windows,{chainHotels:chains});
 if(trips.some(t=>t.day.id===day.id)&&scheduleDay===day&&day.legs.length===0&&day.visits.length===0)pending.push(issue('GENERAL_EXCURSION_LOCAL_CHAIN_UNKNOWN',day.id));
 for(const f of findings)(f.code==='LEG_MISSING'?pending:issues).push(f);
 return findings;
}
function dailyLegWindow(leg,stay,intervals,issues,pending){
 if([leg.mode,leg.departAt,leg.arriveAt,leg.durationMinutes].includes(null))pending.push(issue('GENERAL_DAILY_TRANSPORT_UNRESOLVED',leg.id));
 const p=instant(leg.departAt),a=instant(leg.arriveAt),d=leg.durationMinutes;
 activityWindow(p??(a!==null&&d!==null?a-d*MINUTE:null),a??(p!==null&&d!==null?p+d*MINUTE:null),leg.id,intervals,stay.start,stay.end,issues);
}
function dayTimingIssues(day,lastEnd,stay,intervals,issues,pending,transfer){
 try{
  const start=epoch(day,day.start),end=epoch(day,day.end);
  if(lastEnd!==null&&start<lastEnd)issues.push(issue('GENERAL_DAY_ABSOLUTE_ORDER_CONFLICT',day.id));
  lastEnd=end;
  for(const visit of day.visits)activityWindow(epoch(day,visit.start),epoch(day,visit.start+visit.durationMinutes),visit.id,intervals,stay.start,stay.end,issues);
  for(const leg of day.legs)dailyLegWindow(leg,transfer?.firstId===leg.id?transfer.originWindow:stay,intervals,issues,pending);
 }catch{issues.push(issue('GENERAL_DAY_LOCAL_TIME_CONFLICT',day.id))}
 return lastEnd;
}
function dayIssues(days,journey,context,stops,groups,intervals,daily,issues,pending){
 const ids=index(days,issues),seenSubjects=new Set();
 const excursions=new Map(wholeExcursionValidations(journey,days).map(e=>[e.day.id,e]));
 const {arrival,departure}=travelWindowBounds(journey,context,intervals,issues);
 const windows=dayStayWindows(journey,intervals,daily.trips,excursions,arrival,departure);
 const bindings=dayBindingIssues(journey,context,ids,stops,groups,daily,issues,pending);
 const topology=generalJourneyTopology(journey,days);
 let lastEnd=null;const transferStarts=new Map();
 for(const day of days){
  if(!bindings.has(day.id)||!inTrip(day.date,context))issues.push(issue('GENERAL_DAY_CONTEXT_CONFLICT',day.id));
  daySubjectIssues(day,seenSubjects,intervals,issues);
  const transfer=oneWayTransferDay(journey,days,day,topology,intervals,epoch);
  if(transfer){transfer.originWindow.start??=arrival;transferStarts.set(day.id,transfer.firstId)}
  const findings=dayScheduleFindings(day,daily,excursions.get(day.id),windows,issues,pending,transfer);
  if(findings.some(f=>f.code==='DAY_TIME_REPRESENTATION_REVIEW'))continue;
  const stay=windows.get(day.id)??{start:arrival,end:departure};
  lastEnd=dayTimingIssues(day,lastEnd,stay,intervals,issues,pending,transfer);
 }
 return transferStarts;
}
export function reviewGeneralJourneyResponse(snapshot,raw){
 const current=referenceGeneralTaskDefinition();
 const flexible=referenceGeneralTaskDefinition({flexibleDates:true});
 const legacyFlexible=referenceGeneralTaskDefinition({flexibleDates:true,legacyFlexibleDateAnchor:true});
 const prior=referenceGeneralTaskDefinition({legacyTravelOptions:true});
 const priorFlexible=referenceGeneralTaskDefinition({flexibleDates:true,legacyTravelOptions:true});
 const anchored=[flexible,priorFlexible];
 const definitions=[current,...anchored,prior,legacyFlexible,referenceGeneralTaskDefinition({legacyTopologyInstructions:true}),referenceGeneralTaskDefinition({legacyInstructions:true})];
 const definition=definitions.find(item=>item.fingerprint===snapshot.taskIdentity?.fingerprint)??current;
 const value=readVersionedPlanTaskValue({identity:snapshot.taskIdentity,raw},definition);
 const flexibleDates=anchored.includes(definition)||definition===legacyFlexible;
 const dates=generalDateProposalContext(JSON.parse(snapshot.requestBody.input),value,flexibleDates,anchored.includes(definition));
 if(value.result==='needs_input'){
  if(value.journey!==null||value.days.length!==0||!label(value.question?.question))throw new Error('GENERAL_MODEL_RESPONSE_INVALID');
  return {status:'needs_input',question:value.question,issues:[],pending:[],approvalBlockers:[],draftBlockers:[],canSave:false,canApprove:false,canSaveDraft:false,
   ...(flexibleDates?{dateProposal:null}:{})};
 }
 if(value.question!==null||value.journey===null||!value.days.length)throw new Error('GENERAL_MODEL_RESPONSE_INVALID');
 const {context}=dates,issues=[],pending=[];
 if(dates.conflict)issues.push(issue('GENERAL_DATE_PROPOSAL_CONFLICT'));
 if(dates.past)issues.push(issue('GENERAL_DATE_PROPOSAL_PAST'));
 // Adapter only: V4 has independent nullable boundaries. The shared V3
 // normalizer sees the original main segments, never fabricated endpoints.
 const rawJourney=value.journey,journey={...rawJourney,generalTopology:true,
  travelSegments:[rawJourney.outbound.segment,...rawJourney.intercity,rawJourney.return.segment].filter(Boolean)};
 const normalized=normalizeWholeReferenceEndpoints({journey,days:value.days}).plan;
 const days=normalized.days,daily=wholeDailyBindingContext(journey,days);
 const stops=index(journey.stops,issues,['origin','return_city']);
 for(const stop of stops.values()){
  if(!label(stop.city)||!zoneValid(stop.zone)||!inTrip(stop.arrivalDate,context)||!inTrip(stop.departureDate,context)||stop.arrivalDate>stop.departureDate){
   issues.push(issue('GENERAL_STOP_CONTEXT_CONFLICT',stop.id));
  }
 }
 const topology=generalJourneyTopology(journey,days);
 endpointIssues(journey,context,stops,topology,issues,pending);
 const intervals=segmentIssues(journey,context,stops,daily.trips,issues,pending),groups=lodgingIssues(journey,stops,issues,pending);
 coverageIssues(value.days,journey,context,issues,pending);
 const transferStarts=dayIssues(days,journey,context,stops,groups,intervals,daily,issues,pending);
 protectedIssues(value.days,context.ownedAppointments,issues,pending);
 // A schema-checked plan is a preservable draft even when it cannot be
 // approved. Unknown transport for a scheduled visit remains an explicit
 // approval blocker; an empty travel day can retain unresolved boundaries.
 const incomplete=pending.filter(item=>item.code==='LEG_MISSING'&&
  value.days.some(day=>day.id===item.dayId&&(day.visits.length||day.legs.length)));
 const approvalBlockers=[...issues,...incomplete],canApprove=approvalBlockers.length===0;
 // Ambiguous subject identities cannot safely identify a native saved
 // record's elements. The raw reply remains recoverable from the ledger.
 const draftBlockers=issues.filter(item=>item.code==='GENERAL_ID_CONFLICT');
 const normalizedLegEndpoints=days.flatMap(day=>day.legs.map(({id,fromId,toId})=>({dayId:day.id,legId:id,fromId:transferStarts.get(day.id)===id?day.id+':start':fromId,toId})));
 return {status:issues.length?'review_needed':'conditional',claims:value,issues,pending,normalizedLegEndpoints,
  ...(flexibleDates?{dateProposal:value.dateProposal}:{}),
  approvalBlockers,draftBlockers,canSave:canApprove,canApprove,canSaveDraft:draftBlockers.length===0};
}
