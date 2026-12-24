// #596/#603: objective diagnostics for shape-checked whole-journey claims.
// No scheduling, evidence confirmation, source calls, booking or persistence.
// Unknown timing/missing coverage is reviewable; known contradictions are
// identified without inventing dates, transport, lodging or another itinerary.
import {localInstant} from './research-transport.mjs';
import {inspectPartialReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {referenceExcursionChain,referenceExcursionMainBoundaryChain,referenceExcursionStationAliases,stationReferenceTokens} from './reference-whole-leg-chains.mjs';
import {matchingGeneralHotel,sameGeneralPlace} from './reference-general-place-identity.mjs';
import {referenceDateCoverage} from './reference-partial-body.mjs';
import {generalJourneyTopology} from './reference-general-topology.mjs';

const DAY=86400000,MINUTE=60000;
const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
 Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const label=value=>typeof value==='string'&&value.trim().length>0;
const duration=value=>Number.isSafeInteger(value)&&value>=0;
const diagnostic=(code,subjectId=null,dayId=null)=>({code,dayId,subjectId});
const fail=()=>Object.assign(new Error('REFERENCE_WHOLE_CONTEXT_REQUIRED'),{code:'REFERENCE_WHOLE_CONTEXT_REQUIRED'});

function calendar(zone){
 if(!label(zone))return null;
 try{return new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})}
 catch{return null}
}
function dateAt(format,instant){
 const parts=Object.fromEntries(format.formatToParts(instant).map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
}
function stamp(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||
  !date(value.slice(0,10)))return null;
 const at=Date.parse(value);
 return Number.isFinite(at)?at:null;
}
function index(rows,code,issues,{reserved=[]}={}){
 const result=new Map(),seen=new Set(reserved);
 for(const row of rows){
  if(!label(row.id)||seen.has(row.id)){issues.push(diagnostic(code,row.id));continue}
  seen.add(row.id);result.set(row.id,row);
 }
 return result;
}
function stopDates(stop){
 return date(stop.arrivalDate)&&date(stop.departureDate)&&stop.arrivalDate<=stop.departureDate;
}
function stopContext(journey,issues,expectedDates){
 const stops=index(journey.stops,'WHOLE_STOP_ID_INVALID',issues,{reserved:['origin']});
 const origin={...journey.origin,id:'origin',arrivalDate:expectedDates.endDate,departureDate:expectedDates.startDate};
 const endpoints=new Map([['origin',origin],...stops]);
 const calendars=new Map();
 if(!stops.size)issues.push(diagnostic('WHOLE_STOP_MISSING'));
 for(const endpoint of endpoints.values()){
  const format=calendar(endpoint.zone);
  if(!format||!label(endpoint.city)||(endpoint.id!=='origin'&&!stopDates(endpoint))){
   issues.push(diagnostic('WHOLE_STOP_CONTEXT_INVALID',endpoint.id));continue;
  }
  calendars.set(endpoint.id,format);
 }
 return {stops,endpoints,calendars};
}
// Only explicit structured destination fields are checked. Free-text
// multi-city requests remain the model's job; label agreement is not place
// identity. A mismatch retains the whole candidate for focused review.
function comparableLabel(value){
 return typeof value==='string'?value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():null;
}
function destinationMatches(stop,city,country){
 return (city===null||comparableLabel(stop.city)===city)&&
  (country===null||comparableLabel(stop.country)===country);
}
function destinationIssues(stops,expected,issues){
 const city=comparableLabel(expected.destinationCity),country=comparableLabel(expected.destinationCountry);
 if(city===null&&country===null)return;
 if(![...stops.values()].some(stop=>destinationMatches(stop,city,country))){
  issues.push(diagnostic('WHOLE_DESTINATION_CONTEXT_REVIEW'));
 }
}
function edgeRole(from,to){
 if(from==='origin')return 'outbound';
 return to==='origin'?'return':'intercity';
}
function expectedEdges(stops,base=null){
 const ids=['origin',...stops.keys()];
 if(base)ids.push(base.id);
 ids.push('origin');
 return ids.slice(1).map((to,i)=>({from:ids[i],to,role:edgeRole(ids[i],to)}));
}
function matchesEdge(row,edge){
 return edge&&row.fromStopId===edge.from&&row.toStopId===edge.to&&row.role===edge.role;
}
// Recognise an explicit A → B → A, never manufacture the return from a hotel.
// The base stay spans the excursion. The two internal legs use the excursion
// date, not the first arrival and final departure dates of the base.
function dayTrip(journey,days,stops){
 if(stops.size!==2||(!journey.generalTopology&&journey.travelSegments.length!==4))return null;
 const [base,away]=stops.values(),date=away.arrivalDate;
 if(date!==away.departureDate||base.zone!==away.zone||
    date<base.arrivalDate||date>=base.departureDate)return null;
 const edges=expectedEdges(stops,base);
 const general=journey.generalTopology===true;
 const segments=general?journey.intercity:journey.travelSegments.slice(1,3);
 if(general){
  if(journey.outbound.stopId!==base.id||journey.return.stopId!==base.id||
   segments.length!==2||!segments.every((row,i)=>matchesEdge(row,edges[i+1])))return null;
 }else if(!journey.travelSegments.every((row,i)=>matchesEdge(row,edges[i])))return null;
 const day=days.find(d=>d.date===date&&stopDayMatches(d,away));
 if(!day||!journey.dayBindings.some(b=>b.dayId===day.id&&b.stopId===away.id))return null;
 return {base,day,edges,segments,boundaries:general?[journey.outbound.segment,journey.return.segment].filter(Boolean):[journey.travelSegments[0],journey.travelSegments[3]]};
}
function excursionReservedIds(journey,days){
 return new Set(['origin','start','end',...journey.stops.map(s=>s.id),
  ...journey.travelSegments.map(s=>s.id),...journey.lodging.flatMap(g=>[g.id,...g.options.map(o=>o.id)]),
  ...days.flatMap(day=>[day.id,day.id+':start',day.id+':end',...day.visits.map(v=>v.id),
   ...day.legs.map(l=>l.id),...day.preliminaryOptions.map(o=>o.id)])]);
}
function excursionValidation(journey,days,trip){
 if(!trip)return null;
 const occupied=excursionReservedIds(journey,days);
 return referenceExcursionChain(trip.day,trip.segments,occupied)??(journey.generalTopology?
  referenceExcursionMainBoundaryChain(trip.day,trip.segments,occupied,excursionBoundaryHotels(journey,days,trip)):null);
}
function excursionBoundaryHotels(journey,days,trip){
 const selected=selectedWholeHotels(journey,days);
 const index=days.findIndex(day=>day.id===trip.day.id);
 const morning=previousWholeHotel(journey,days[index-1],trip.day,selected,{allDays:days});
 const evening=selected.get(trip.day.id);
 const options=journey.lodging.filter(group=>group.stopId===trip.base.id).flatMap(group=>group.options);
 return {start:options.find(option=>option.id===morning),end:options.find(option=>option.id===evening)};
}
function journeyTrips(journey,days){
 if(journey.generalTopology)return generalJourneyTopology(journey,days).trips;
 const trip=dayTrip(journey,days,new Map(journey.stops.map(s=>[s.id,s])));
 return trip?[trip]:[];
}
export function wholeExcursionValidations(journey,days){
 return journeyTrips(journey,days).map(trip=>excursionValidation(journey,days,trip)).filter(Boolean);
}
export function wholeExcursionValidation(journey,days){
 return wholeExcursionValidations(journey,days)[0]??null;
}
// Only recognised, uniquely bound same-day A→B→A topology is eligible.
function stationAlias(journey,days,trip){
 if(days.filter(d=>d.id===trip.day.id||d.date===trip.day.date).length!==1||
  journey.dayBindings.filter(b=>b.dayId===trip.day.id).length!==1)return null;
 const occupied=excursionReservedIds(journey,days);
 for(const day of days)if(day!==trip.day)for(const leg of day.legs){
  occupied.add(leg.fromId);occupied.add(leg.toId);
 }
 for(const segment of trip.boundaries){
  for(const place of [segment.fromPlace,segment.toPlace])for(const token of stationReferenceTokens(place))occupied.add(token);
 }
 return referenceExcursionStationAliases(trip.day,trip.segments,occupied);
}
export function wholeExcursionStationAliasList(journey,days){
 if(new Set(journey.stops.map(s=>s.id)).size!==journey.stops.length||
  new Set(journey.travelSegments.map(s=>s.id)).size!==journey.travelSegments.length)return [];
 return journeyTrips(journey,days).map(trip=>stationAlias(journey,days,trip)).filter(Boolean);
}
// In V4 a daily excursion can describe only its away-city interval.
// The main segments bound that interval, rather than becoming local
// edges. Resolve only the explicit directional endpoints, with identity
// and time evidence; never insert the main segments into the local path.
function awayBoundaryReferences(journey,days,trip){
 const {day,segments:[out,back]}=trip;
 if(days.filter(d=>d.id===day.id||d.date===day.date).length!==1||
  journey.dayBindings.filter(b=>b.dayId===day.id).length!==1)return null;
 const occupied=excursionReservedIds(journey,days);
 for(const other of days.filter(d=>d!==day))for(const leg of other.legs){
  occupied.add(leg.fromId);occupied.add(leg.toId);
 }
 const refs=day.legs.flatMap(l=>[l.fromId,l.toId]);
 const start=out.id+':to',end=back.id+':from';
 const allowed=new Set([start,end]),mainIds=journey.travelSegments.flatMap(s=>[s.id+':from',s.id+':to']);
 if([...allowed].some(id=>occupied.has(id))||
  mainIds.some(id=>refs.includes(id)&&(!allowed.has(id)||refs.filter(ref=>ref===id).length!==1)))return null;
 const aliasStart=day.legs[0]?.fromId===start,aliasEnd=day.legs.at(-1)?.toId===end;
 if(!aliasStart&&!aliasEnd||refs.includes(start)!==aliasStart||refs.includes(end)!==aliasEnd)return null;
 return {aliasStart,aliasEnd};
}
function awayBoundaryTimes(day,out,back){
 const arrival=stamp(out.arriveAt),departure=stamp(back.departAt);
 try{return arrival!==null&&departure!==null&&arrival<=boundary(day,day.start)&&departure>=boundary(day,day.end)}
 catch{return false}
}
function awayBoundaryAlias(journey,days,trip){
 const {day,segments:[out,back]}=trip;
 const positions=awayBoundaryReferences(journey,days,trip);
 if(!positions)return null;
 const {aliasStart,aliasEnd}=positions;
 if(aliasStart&&!sameGeneralPlace(day.startPlace,out.toPlace)||
  aliasEnd&&!sameGeneralPlace(day.endPlace,back.fromPlace)||!awayBoundaryTimes(day,out,back))return null;
 const changes=[],legs=day.legs.map((leg,i)=>{
  const fromId=aliasStart&&i===0?day.id+':start':leg.fromId;
  const toId=aliasEnd&&i===day.legs.length-1?day.id+':end':leg.toId;
  if(fromId===leg.fromId&&toId===leg.toId)return leg;
  changes.push({dayId:day.id,legId:leg.id,fromId,toId});
  return {...leg,fromId,toId};
 });
 return {day:{...day,legs},changes};
}
export function wholeExcursionAwayBoundaryAliases(journey,days){
 if(!journey.generalTopology||new Set(journey.travelSegments.map(s=>s.id)).size!==journey.travelSegments.length)return [];
 return journeyTrips(journey,days).map(trip=>awayBoundaryAlias(journey,days,trip)).filter(Boolean);
}
export function wholeExcursionStationAliases(journey,days){
 return wholeExcursionStationAliasList(journey,days)[0]??null;
}
function tripWindowIssue(interval,day,outward,minutes,fullDay){
 try{
  const start=boundary(day,0),end=boundary(day,1440);
  const {depart,arrive}=interval;
  if(fullDay)return [depart,arrive].some(t=>t!==null&&(t<boundary(day,day.start)||t>boundary(day,day.end)))||
   (minutes!==null&&minutes*MINUTE>boundary(day,day.end)-boundary(day,day.start));
  const limit=boundary(day,outward?day.start:day.end);
  if(depart===null&&arrive===null){
   const available=outward?limit-start:end-limit;
   return minutes!==null&&minutes*MINUTE>available;
  }
  return outward?(arrive??depart)>limit:(depart??arrive)<limit;
 }catch{return true}
}
function endpointDate(at,endpointId,field,context,tripDate){
 const endpoint=context.endpoints.get(endpointId),format=context.calendars.get(endpointId);
 return at===null||!endpoint||!format||dateAt(format,at)===(tripDate??endpoint[field]);
}
function timeBounds(depart,arrive,minutes){
 // Derive bounds for consistency checks only. Never copy these values into
 // the proposal; an unknown provider timestamp stays null in the result.
 if(minutes!==null){
  if(depart!==null&&arrive===null)arrive=depart+minutes*MINUTE;
  if(arrive!==null&&depart===null)depart=arrive-minutes*MINUTE;
 }
 if([depart,arrive].some(at=>at!==null&&!Number.isFinite(new Date(at).getTime())))return null;
 if(depart!==null&&arrive!==null&&(arrive<depart||
  (minutes!==null&&(arrive-depart)/MINUTE!==minutes)))return null;
 return {depart,arrive};
}
function segmentTiming(segment,context,issues,pending,tripDate){
 const {id,departAt,arriveAt,durationMinutes}=segment;
 const depart=stamp(departAt),arrive=stamp(arriveAt);
 if((departAt!==null&&depart===null)||(arriveAt!==null&&arrive===null)||
  (durationMinutes!==null&&!duration(durationMinutes))){
  issues.push(diagnostic('WHOLE_TRANSPORT_TIME_INVALID',id));return null;
 }
 const bounds=timeBounds(depart,arrive,durationMinutes);
 if(!bounds){issues.push(diagnostic('WHOLE_TRANSPORT_TIME_ARITHMETIC',id));return null}
 if(!endpointDate(bounds.depart,segment.fromStopId,'departureDate',context,tripDate)||
  !endpointDate(bounds.arrive,segment.toStopId,'arrivalDate',context,tripDate)){
  issues.push(diagnostic('WHOLE_TRANSPORT_LOCAL_DATE_MISMATCH',id));
 }
 if([depart,arrive,durationMinutes].includes(null))pending.push(diagnostic('WHOLE_TRANSPORT_TIMING_UNKNOWN',id));
 return {id,...bounds};
}
function transportIssues(journey,context,issues,pending){
 const rows=journey.travelSegments,expected=context.trip?.edges??expectedEdges(context.stops);
 index(rows,'WHOLE_TRANSPORT_ID_INVALID',issues);
 if(rows.length!==expected.length)issues.push(diagnostic('WHOLE_TRANSPORT_CHAIN_INCOMPLETE'));
 return transportIntervals(rows,context,issues,pending,expected);
}
function transportIntervals(rows,context,issues,pending,expected=null){
 const intervals=[];let lastKnown=null;
 for(const [i,row] of rows.entries()){
  const edge=expected?.[i];
  if(expected!==null&&!matchesEdge(row,edge)){
   issues.push(diagnostic('WHOLE_TRANSPORT_CHAIN_MISMATCH',row.id));
  }
  const day=row.role==='intercity'?context.trip?.day:null;
  const interval=segmentTiming(row,context,issues,pending,day?.date);
  if(!interval)continue;
  const known=[interval.depart,interval.arrive].filter(at=>at!==null);
  const outsideDayTrip=day&&tripWindowIssue(interval,day,i===1,row.durationMinutes,context.excursion!==null&&context.excursion!==undefined);
  if(outsideDayTrip||known.some(at=>lastKnown!==null&&at<lastKnown)){
   issues.push(diagnostic('WHOLE_TRANSPORT_ORDER_CONFLICT',row.id));
  }
  if(known.length)lastKnown=Math.max(lastKnown??known[0],...known);
  if(interval.depart!==null||interval.arrive!==null)intervals.push(interval);
 }
 return intervals;
}
function lodgingNights(group,stop,seen,issues){
 if(!group.nights.length)issues.push(diagnostic('WHOLE_LODGING_NIGHTS_INVALID',group.id));
 let previous=null;
 for(const night of group.nights){
  if(!date(night)||!stop||night<stop.arrivalDate||night>=stop.departureDate||
   (previous!==null&&Date.parse(night)-Date.parse(previous)!==DAY)){
   issues.push(diagnostic('WHOLE_LODGING_NIGHTS_INVALID',group.id));
  }
  if(seen.has(night))issues.push(diagnostic('WHOLE_LODGING_NIGHT_DUPLICATE',group.id));
  seen.add(night);previous=night;
 }
}
function lodgingIssues(journey,context,issues,pending){
 const groups=index(journey.lodging,'WHOLE_LODGING_ID_INVALID',issues),seen=new Set();
 for(const group of journey.lodging){
  lodgingNights(group,context.stops.get(group.stopId),seen,issues);
  const options=index(group.options,'WHOLE_LODGING_OPTION_ID_INVALID',issues);
  if(group.chosenOptionId!==null&&!options.has(group.chosenOptionId)){
   issues.push(diagnostic('WHOLE_LODGING_SELECTION_INVALID',group.id));
  }
  if(group.chosenOptionId===null)pending.push(diagnostic('WHOLE_LODGING_SELECTION_UNKNOWN',group.id));
 }
 // No requirement to invent accommodation on an uncovered night: the model
 // can propose overnight travel or leave accommodation unresolved.
 return groups;
}
// A return that arrives on the next local date can end in the origin city.
// The return segment remains the main transport, never a daily leg or hotel.
function overnightReturn(journey,context){
 const origin=context.endpoints.get('origin'),last=context.trip?.base??[...context.stops.values()].at(-1);
 const segment=journey.travelSegments.at(-1);
 if(!last||last.departureDate>=origin.arrivalDate||segment?.role!=='return'||
  segment.fromStopId!==last.id||segment.toStopId!=='origin')return null;
 return {origin,segment};
}
function originDayMatches(day,returnTrip){
 if(!day||!returnTrip)return false;
 const {origin,segment}=returnTrip;
 if(day.city!==origin.city||day.zone!==origin.zone||day.date!==origin.arrivalDate)return false;
 const arrive=stamp(segment.arriveAt);
 if(arrive===null)return true; // other diagnostics retain unknown timing
 try{return boundary(day,day.start)>=arrive}catch{return false}
}
function sameAnchor(left,right){
 return left!=null&&right!=null&&label(left.name)&&left.name===right.name&&left.address===right.address;
}
function arrivalOnly(day,segment){
 return stamp(segment.arriveAt)!==null&&!day.visits.length&&!day.legs.length&&
  sameAnchor(day.startPlace,segment.toPlace)&&sameAnchor(day.endPlace,segment.toPlace);
}
function stopDayMatches(day,stop){
 return day&&stop&&day.city===stop.city&&day.zone===stop.zone&&
  day.date>=stop.arrivalDate&&day.date<=stop.departureDate;
}
// A checkout binding identifies the previous night's actual selected
// lodging; the nights array remains the sole record of overnight stays.
function checkoutPlaceMatches(day,option,general){
 const place=day.startPlace;
 if(!place||!option)return false;
 if(general&&matchingGeneralHotel(place,option))return true;
 return label(place.name)&&label(option.name)&&place.name.trim()===option.name.trim()&&
  (!label(place.address)||!label(option.address)||place.address.trim()===option.address.trim());
}
function checkoutHotelVisit(day,option,general){
 return checkoutPlaceMatches(day,option,general)||day.legs.some(leg=>leg.fromId===option.id||leg.toId===option.id);
}
function previousCheckoutHotel(day,group,previous,hotels,journey,trip){
 if(!previous||Date.parse(day.date)-Date.parse(previous.date)!==DAY||
  group.nights.at(-1)!==previous.date||hotels.get(previous.id)!==group.chosenOptionId)return false;
 return journey.dayBindings.some(b=>b.dayId===previous.id&&hotelStopId(b,trip)===group.stopId&&b.lodgingGroupId===group.id);
}
function checkoutBindings(journey,days,context,groups,hotels,legacyCal07){
 const accepted=new Set(),byDay=new Map(days.map((day,index)=>[day.id,index]));
 for(const binding of journey.dayBindings){
  const index=byDay.get(binding.dayId),day=days[index],stop=context.stops.get(binding.stopId);
  const group=groups.get(binding.lodgingGroupId);
  if(!day||!stop||day.date!==stop.departureDate||!group||group.stopId!==stop.id||
   group.nights.includes(day.date)||!previousCheckoutHotel(day,group,days[index-1],hotels,journey,legacyCal07?null:context.trip))continue;
  const option=group.options.find(o=>o.id===group.chosenOptionId);
  if(option&&checkoutHotelVisit(day,option,journey.generalTopology))accepted.add(binding);
 }
 return accepted;
}
function dayLodgingIssues(binding,day,stop,groups,issues,pending,checkout){
 if(binding.lodgingGroupId!==null){
  const group=groups.get(binding.lodgingGroupId);
  if(binding.stopId==='origin'||!group||group.stopId!==stop?.id||!day||(!group.nights.includes(day.date)&&!checkout)){
   issues.push(diagnostic('WHOLE_DAY_LODGING_BINDING_INVALID',binding.lodgingGroupId,binding.dayId));
  }
 }else if(day&&[...groups.values()].some(group=>group.stopId===stop?.id&&group.nights.includes(day.date))){
  issues.push(diagnostic('WHOLE_DAY_LODGING_BINDING_MISSING',null,binding.dayId));
 }else if(day&&stop&&day.date<stop.departureDate){
  pending.push(diagnostic('WHOLE_LODGING_NIGHT_UNKNOWN',stop.id,day.id));
 }
}
function dayBindings(journey,days,context,groups,issues,pending,checkout){
 const byDay=new Map(days.map(day=>[day.id,day])),seen=new Set(),arrivalOnlyDays=new Set();
 const returnTrip=overnightReturn(journey,context);
 for(const binding of journey.dayBindings){
  const day=byDay.get(binding.dayId),stop=context.stops.get(binding.stopId);
  const originBinding=binding.stopId==='origin';
  const matches=originBinding?originDayMatches(day,returnTrip):stopDayMatches(day,stop);
  if(!matches||seen.has(binding.dayId)){
   issues.push(diagnostic('WHOLE_DAY_BINDING_INVALID',binding.stopId,binding.dayId));
  }else if(originBinding&&binding.lodgingGroupId===null&&arrivalOnly(day,returnTrip.segment)){
   arrivalOnlyDays.add(day.id);
  }
  seen.add(binding.dayId);
  const home=context.trip&&day===context.trip.day?context.trip.base:stop;
  dayLodgingIssues(binding,day,home,groups,issues,pending,checkout.has(binding));
 }
 for(const day of days){
  if(!seen.has(day.id))issues.push(diagnostic('WHOLE_DAY_BINDING_MISSING',null,day.id));
 }
 return arrivalOnlyDays;
}
function boundary(day,minute){
 if(!Number.isSafeInteger(minute)||minute<0||minute>1440)throw fail();
 const local=minute===1440?new Date(Date.parse(day.date)+DAY).toISOString().slice(0,10):day.date;
 return Date.parse(localInstant(local,minute%1440,day.zone));
}
function completeInterval({depart,arrive}){
 return depart!==null&&arrive!==null&&depart<arrive;
}
// A known departure/arrival strictly inside another occupied interval is
// a conflict even when the other transport endpoint and duration are unknown.
// A shared boundary or two incomplete intervals alone do not establish it.
function partialEndpointInside({depart,arrive},interval){
 if((depart===null)===(arrive===null))return false;
 const at=depart??arrive;
 return interval.depart<at&&at<interval.arrive;
}
function intervalConflict(left,right,checkPartialTransportEndpoints){
 const leftComplete=completeInterval(left),rightComplete=completeInterval(right);
 if(leftComplete&&rightComplete)return left.depart<right.arrive&&right.depart<left.arrive;
 if(!checkPartialTransportEndpoints)return false;
 if(leftComplete)return partialEndpointInside(right,left);
 if(rightComplete)return partialEndpointInside(left,right);
 return false;
}
function overlap(interval,intervals,checkPartialTransportEndpoints){
 return intervals.some(other=>intervalConflict(interval,other,checkPartialTransportEndpoints));
}
// An activity may be wholly outside the stay without overlapping a flight.
// The opposite endpoint is only a conservative bound when duration is unknown.
// The excursion's internal legs already bracket the away day in tripWindowIssue;
// they must not shorten the base stay on either side of that day.
function stopWindows(journey,intervals,trip){
 const byId=new Map(intervals.map(i=>[i.id,i])),arrival=new Map(),departure=new Map();
 for(const segment of journey.travelSegments){
  if(trip&&segment.role==='intercity')continue;
  const interval=byId.get(segment.id);
  if(!interval)continue;
  arrival.set(segment.toStopId,interval.arrive??interval.depart);
  departure.set(segment.fromStopId,interval.depart??interval.arrive);
 }
 const windows=new Map();
 for(const {dayId,stopId} of journey.dayBindings){
  if(stopId!=='origin')windows.set(dayId,{start:arrival.get(stopId),end:departure.get(stopId)});
 }
 return windows;
}
function stayConflicts({depart,arrive},window){
 const conflicts=[];
 if(!window)return conflicts;
 const start=depart??arrive,end=arrive??depart;
 if(start!==null&&window.start!==undefined&&start<window.start)conflicts.push('before_arrival');
 if(end!==null&&window.end!==undefined&&end>window.end)conflicts.push('after_departure');
 return conflicts;
}
function outsideStay(interval,window){
 return stayConflicts(interval,window).length>0;
}
function dayOrderReasons(day,window,subjects){
 const reasons=new Set();
 function add(kind,interval){
  for(const direction of stayConflicts(interval,window))reasons.add(kind+'_'+direction);
 }
 for(const visit of day.visits){
  if(subjects.has(visit.id))add('visit',{depart:boundary(day,visit.start),
   arrive:boundary(day,visit.start+visit.durationMinutes)});
 }
 for(const leg of day.legs){
  if(subjects.has(leg.id))add('transfer',timeBounds(stamp(leg.departAt),stamp(leg.arriveAt),leg.durationMinutes));
 }
 return [...reasons];
}
// Schedule inspection skips identity checks on an invalid day.
const ambiguousOrderCodes=new Set(['DAY_TIME_REPRESENTATION_REVIEW','DAY_ORDER_OR_ID_REVIEW','SUBJECT_ID_DUPLICATE',
  'WHOLE_DAY_BINDING_INVALID','WHOLE_TRANSPORT_ID_REUSED']);
// Only explain day-specific findings from strict replay. Segment-only findings
// and ambiguous identities stay general. Keep the persisted diagnostics intact.
export function reviewTransportOrder({journey,days},{issues,candidate}){
 const conflicts=issues.filter(i=>i.code==='WHOLE_TRANSPORT_ORDER_CONFLICT'&&i.dayId!==null);
 if(!conflicts.length||issues.some(i=>ambiguousOrderCodes.has(i.code)))return [];
 const problems=[];
 const context=stopContext(journey,problems,candidate);
 context.trip=dayTrip(journey,days,context.stops);
 context.excursion=excursionValidation(journey,days,context.trip);
 const intervals=transportIssues(journey,context,problems,[]);
 if(problems.some(i=>i.code!=='WHOLE_TRANSPORT_ORDER_CONFLICT'))return [];
 const windows=stopWindows(journey,intervals,context.trip);
 return days.map(day=>{
  const subjects=new Set(conflicts.filter(i=>i.dayId===day.id).map(i=>i.subjectId));
  return dayOrderReasons(day,windows.get(day.id),subjects);
 });
}
function activityConflict(interval,checks,overlapCode){
 if(overlap(interval,checks.intervals,checks.checkPartialTransportEndpoints))return overlapCode;
 return outsideStay(interval,checks.window)?'WHOLE_TRANSPORT_ORDER_CONFLICT':null;
}
function visitOverlap(day,visit,checks,issues){
 try{
  const depart=boundary(day,visit.start),arrive=boundary(day,visit.start+visit.durationMinutes);
  const code=activityConflict({depart,arrive},checks,'WHOLE_VISIT_TRANSPORT_OVERLAP');
  if(code)issues.push(diagnostic(code,visit.id,day.id));
 }catch{issues.push(diagnostic('WHOLE_VISIT_LOCAL_TIME_REVIEW',visit.id,day.id))}
}
function dayTransportIssues(days,segments,intervals,issues,pending,checkPartialTransportEndpoints,windows){
 const travelIds=new Set(segments.map(s=>s.id));
 for(const day of days){
  const checks={intervals,checkPartialTransportEndpoints,window:windows?.get(day.id)};
  for(const leg of day.legs){
   if(travelIds.has(leg.id))issues.push(diagnostic('WHOLE_TRANSPORT_ID_REUSED',leg.id,day.id));
   const depart=stamp(leg.departAt),arrive=stamp(leg.arriveAt);
   const known=timeBounds(depart,arrive,leg.durationMinutes);
   const code=known&&activityConflict(known,checks,'WHOLE_DAILY_TRANSPORT_OVERLAP');
   if(code)issues.push(diagnostic(code,leg.id,day.id));
   if([leg.mode,leg.departAt,leg.arriveAt,leg.durationMinutes].includes(null)){
    pending.push(diagnostic('WHOLE_DAILY_TRANSPORT_UNKNOWN',leg.id,day.id));
   }
  }
  for(const visit of day.visits)visitOverlap(day,visit,checks,issues);
 }
}
function legacySelectedHotels(journey,groups){
 const hotels=new Map();
 for(const binding of journey.dayBindings){
  const group=groups.get(binding.lodgingGroupId);
  if(group?.chosenOptionId&&group.stopId===binding.stopId&&group.options.some(o=>o.id===group.chosenOptionId)){
   hotels.set(binding.dayId,group.chosenOptionId);
  }
 }
 return hotels;
}
// Select only a unique, day-bound hotel anchor. The same ID cannot
// name a different option, day, stop, segment or schedule subject.
function hotelStopId(binding,trip){
 const match=Array.isArray(trip)?trip.find(t=>t.day.id===binding.dayId):trip;
 return match?.day.id===binding.dayId?match.base.id:binding.stopId;
}
function hotelTrip(journey,days,legacyCal07){
 if(legacyCal07)return null;
 return journey.generalTopology?journeyTrips(journey,days):dayTrip(journey,days,new Map(journey.stops.map(s=>[s.id,s])));
}
export function selectedWholeHotels(journey,days,{legacyCal07=false}={}){
 const trip=hotelTrip(journey,days,legacyCal07);
 const occupied=new Set(['start','end',...journey.stops.map(s=>s.id),...journey.travelSegments.map(s=>s.id),
  ...journey.lodging.map(g=>g.id),...days.flatMap(day=>[day.id,day.id+':start',day.id+':end',
   ...[...day.visits,...day.legs,...day.preliminaryOptions].map(s=>s.id)])]);
 const optionCounts=new Map();
 for(const group of journey.lodging)for(const option of group.options){
  optionCounts.set(option.id,(optionCounts.get(option.id)??0)+1);
 }
 const hotels=new Map();
 for(const day of days){
  const bindings=journey.dayBindings.filter(b=>b.dayId===day.id);
  if(bindings.length!==1)continue;
  const binding=bindings[0],groups=journey.lodging.filter(g=>g.id===binding.lodgingGroupId);
  if(groups.length!==1)continue;
  const group=groups[0],id=group.chosenOptionId;
  if(group.stopId===hotelStopId(binding,trip)&&group.nights.includes(day.date)&&label(id)&&
   !occupied.has(id)&&optionCounts.get(id)===1&&group.options.some(o=>o.id===id))hotels.set(day.id,id);
 }
 return hotels;
}
// Prior night's selected hotel remains a real anchor on checkout day.
// The date, unique bindings and same stop are indispensable; do not infer
// a stay from a city's name or construct another lodging group.
export function previousWholeHotel(journey,previous,day,hotels,{legacyCal07=false,allDays}={}){
 if(!previous||Date.parse(day.date)-Date.parse(previous.date)!==DAY)return null;
 const from=journey.dayBindings.filter(b=>b.dayId===previous.id);
 const to=journey.dayBindings.filter(b=>b.dayId===day.id);
 if(from.length!==1||to.length!==1)return null;
 const trip=hotelTrip(journey,journey.generalTopology?(allDays??[previous,day]):[previous,day],legacyCal07);
 if(hotelStopId(from[0],trip)!==hotelStopId(to[0],trip))return null;
 return hotels.get(previous.id)??null;
}
// Internal V4 adapter uses the same proof for hotel identity and checkout.
export function wholeDailyBindingContext(journey,days){
 const stops=new Map(journey.stops.map(s=>[s.id,s])),trips=journeyTrips(journey,days);
 const groups=new Map(journey.lodging.map(g=>[g.id,g])),hotels=selectedWholeHotels(journey,days);
 const checkout=checkoutBindings(journey,days,{stops,trip:trips},groups,hotels,false);
 return {trips,hotels,checkout,chains:wholeHotelChainIds(journey,days,hotels)};
}
export function wholeHotelChainIds(journey,days,hotels=selectedWholeHotels(journey,days),options){
 return new Map(days.map((day,index)=>[day.id,new Set([
  hotels.get(day.id),previousWholeHotel(journey,days[index-1],day,hotels,{...options,allDays:days})
 ].filter(id=>label(id)))]));
}
// The complete v2 journey can preserve a known mode and duration with
// unresolved timestamps or duration. An absent mode, edge or day still blocks.
export function blockingWholePending(item,days,{legacyDaily=false,legacyCal07=false}={}){
 if(['LEG_MISSING','WHOLE_DATE_COVERAGE_PARTIAL'].includes(item.code))return true;
 if(item.code!=='WHOLE_DAILY_TRANSPORT_UNKNOWN')return false;
 if(legacyDaily)return true;
 const legs=days.filter(day=>day.id===item.dayId).flatMap(day=>day.legs.filter(leg=>leg.id===item.subjectId));
 if(legs.length!==1||legs[0].mode===null)return true;
 const leg=legs[0];
 if(legacyCal07||leg.durationMinutes!==null)return !duration(leg.durationMinutes);
 return leg.duration?.basis!=='unknown';
}
function dailyIssues(days,context,arrivalOnlyDays,issues,pending){
 const excursion=context.excursion;
 const plan={days:excursion?days.map(day=>day.id===excursion.day.id?excursion.day:day):days},coverage=referenceDateCoverage(days,context.expectedDates);
 if(coverage.status==='invalid')issues.push(diagnostic('WHOLE_DATE_COVERAGE_INVALID'));
 if(coverage.status==='partial')pending.push(diagnostic('WHOLE_DATE_COVERAGE_PARTIAL'));
 issues.push(...inspectReferenceProtected(plan,context.ownedAppointments));
 for(const item of inspectPartialReferenceSchedule(plan,context.hotels,context.partialWindows,{legacyHotel:context.legacyDaily,chainHotels:context.chainHotels})){
  if(item.code==='LEG_MISSING'&&arrivalOnlyDays.has(item.dayId))continue;
  (item.code==='LEG_MISSING'?pending:issues).push(item);
 }
}

// Trusted dates and appointments come from the owner-bound request, not the
// raw response. The task reader must separately validate the closed schema.
// A clean result is structural consistency only, never readiness or approval.
export function inspectWholeJourneyConsistency({journey,days},{expectedDates,ownedAppointments,linearReview=false,checkPartialTransportEndpoints=true,checkStopOrder=true,legacyDaily=false,legacyHotelChains=false,legacyCheckoutBinding=false,legacyCal07=false}={}){
 if(!date(expectedDates?.startDate)||!date(expectedDates?.endDate)||expectedDates.startDate>expectedDates.endDate||
  !Array.isArray(ownedAppointments)||!Array.isArray(days)||!journey||
  !['stops','travelSegments','lodging','dayBindings'].every(key=>Array.isArray(journey[key]))){throw fail()}
 const issues=[],pending=[];
 const context=stopContext(journey,issues,expectedDates);
 destinationIssues(context.stops,expectedDates,issues);
 if(!linearReview)context.trip=dayTrip(journey,days,context.stops);
 if(!legacyCal07)context.excursion=excursionValidation(journey,days,context.trip);
 const intervals=transportIssues(journey,context,issues,pending);
 const groups=lodgingIssues(journey,context,issues,pending);
 const hotels=legacyDaily?legacySelectedHotels(journey,groups):selectedWholeHotels(journey,days,{legacyCal07});
 const checkout=legacyDaily||linearReview||legacyHotelChains||legacyCheckoutBinding?new Set():checkoutBindings(journey,days,context,groups,hotels,legacyCal07);
 const arrivalOnlyDays=dayBindings(journey,days,context,groups,issues,pending,checkout);
 const stay=linearReview?null:stopWindows(journey,intervals,context.trip);
 const chainHotels=legacyDaily||linearReview||legacyHotelChains?null:wholeHotelChainIds(journey,days,hotels,{legacyCal07});
 if(chainHotels&&context.excursion){
  const anchors=chainHotels.get(context.excursion.day.id);
  for(const id of context.excursion.anchors)anchors.add(id);
 }
 dailyIssues(days,{expectedDates,ownedAppointments,hotels:linearReview?null:hotels,partialWindows:legacyDaily?null:stay,legacyDaily,
  chainHotels,excursion:context.excursion},arrivalOnlyDays,issues,pending);
 const windows=checkStopOrder?stay:null;
 dayTransportIssues(days,journey.travelSegments,intervals,issues,pending,checkPartialTransportEndpoints,windows);
 return {issues,pending};
}


// The dated destination checker already checks bindings and transport roles.
// Reuse objective time diagnostics without manufacturing a V2 origin or a
// segment for an unresolved boundary. No dates are inferred into the snapshot.
export function inspectDatedDestinationTimeConsistency(journey){
 const issues=[],pending=[],endpoints=new Map(),calendars=new Map();
 for(const stop of journey.stops){
  endpoints.set(stop.id,stop);
  const format=calendar(stop.zone);
  if(!format){issues.push(diagnostic('WHOLE_STOP_CONTEXT_INVALID',stop.id));continue}
  calendars.set(stop.id,format);
 }
 const segments=[journey.outbound.segment,...journey.intercity,journey.return.segment].filter(s=>s!==null);
 const intervals=transportIntervals(segments,{endpoints,calendars},issues,pending);
 const days=journey.referencePlan.days;
 for(const item of inspectPartialReferenceSchedule(journey.referencePlan)){
  (item.code==='LEG_MISSING'?pending:issues).push(item);
 }
 dayTransportIssues(days,segments,intervals,issues,pending,true);
 return {issues,pending};
}
