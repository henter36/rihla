// #603: deterministic presentation projection. IDs here identify slots in
// this answer, not real-world places, bookings, or verified sources.
import {validateTravelerAnswer} from './reference-traveler-answer-read.mjs';
import {localInstant} from './research-transport.mjs';
import {travelerAnswerCost} from './reference-traveler-answer-cost.mjs';
const clean=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():null;
const same=(a,b)=>Boolean(clean(a)&&clean(a)===clean(b));
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const literalTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const explicitTime=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const minute=v=>typeof v==='string'&&literalTime.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3,5)):null;
function absolute(v){
 return typeof v==='string'&&explicitTime.test(v)&&date(v.slice(0,10))&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
}
// A timing guard must use the same validated explicit instants as the projection.
export {absolute as travelerExplicitInstant};
const stampDate=v=>absolute(v)!==null?v.slice(0,10):null;
const finding=(code,id)=>({code,id});
const numbered=(rows,prefix)=>rows.map((row,i)=>({...row,id:prefix+'-'+(i+1)}));

function containsDate(stop,day){
 return date(day)&&date(stop.arrivalDate)&&date(stop.departureDate)&&day>=stop.arrivalDate&&day<=stop.departureDate;
}
function uniqueStop(stops,city,day){
 const candidates=stops.filter(s=>same(s.city,city));
 if(candidates.length===1){
  const s=candidates[0];
  if(date(day)&&date(s.arrivalDate)&&date(s.departureDate)&&!containsDate(s,day))return null;
  return s.id;
 }
 const dated=candidates.filter(s=>containsDate(s,day));
 return dated.length===1?dated[0].id:null;
}
function lodgingLink(stays,day){
 if(!date(day.date)||day.overnightCity===null)return null;
 const candidates=stays.filter(s=>same(s.city,day.overnightCity)&&date(s.checkIn)&&date(s.checkOut)&&day.date>=s.checkIn&&day.date<s.checkOut);
 return candidates.length===1?candidates[0].id:null;
}
function samePlace(a,b){
 return same(a?.name,b?.name)&&
  ['address','city','country'].every(key=>!a[key]||!b[key]||same(a[key],b[key]));
}
function adjacentEndpoint(legPlace,neighbor,anchor,anchorId){
 const adjacent=neighbor?.place??(neighbor?.kind==='transport'?null:anchor);
 if(!samePlace(legPlace,adjacent))return null;
 return neighbor?.place?neighbor.id:anchorId;
}
// Replaying a removal never renumbers unrelated entries. Replacements
// keep the slot ID and reference the original idea; only the view changes.
function changedEntries(day,ideas,changes,unresolved){
 const entries=[];
 for(const entry of numbered(day.schedule,day.id+'-entry')){
  const change=changes[entry.id];
  if(change?.kind==='remove_activity'){
   unresolved.push(finding('ACTIVITY_REMOVAL_CONNECTION_REVIEW',entry.id));
   continue;
  }
  if(change?.kind==='replace_activity'){
   const idea=ideas.find(option=>option.id===change.optionId);
   if(!idea)throw new Error('TRAVELER_ANSWER_ACTIVITY_OVERLAY_INVALID');
   const replacement={...idea,id:entry.id,replacementOptionId:idea.id,...change.timing};
   unresolved.push(finding('ACTIVITY_REPLACEMENT_CONNECTION_REVIEW',entry.id));
   unresolved.push(finding('ACTIVITY_REPLACEMENT_TIME_REVIEW',entry.id));
   entries.push(replacement);
  }else entries.push(entry);
 }
 return entries;
}
function dayEntries(day,entries,unresolved){
 return entries.map((entry,i)=>{
  if(entry.kind!=='transport')return entry;
  // Only adjacent, explicitly named endpoints. Never use a similarly
  // named stop elsewhere in the day to paper over a missing connection.
  const previous=entries[i-1],next=entries[i+1];
  const fromId=adjacentEndpoint(entry.from,previous,previous?null:day.startPlace,day.id+':start');
  const toId=adjacentEndpoint(entry.to,next,next?null:day.endPlace,day.id+':end');
  if(fromId===null||toId===null)unresolved.push(finding('TRANSPORT_LINK_UNRESOLVED',entry.id));
  return {...entry,links:{fromId,toId}};
 });
}
function groupDays(answer,stops,stays,unresolved,changes){
 return numbered(answer.days,'day').map(day=>{
  const stopId=uniqueStop(stops,day.city,day.date),lodgingId=lodgingLink(stays,day);
  if(stopId===null)unresolved.push(finding('DAY_STOP_UNRESOLVED',day.id));
  if(day.overnightCity!==null&&lodgingId===null)unresolved.push(finding('DAY_LODGING_UNRESOLVED',day.id));
  const ideas=numbered(day.optionalIdeas,day.id+'-idea'),entries=changedEntries(day,ideas,changes,unresolved);
  const used=new Set(entries.map(entry=>entry.replacementOptionId).filter(Boolean));
  return {...day,stopId,lodgingId,schedule:dayEntries(day,entries,unresolved),optionalIdeas:ideas.filter(idea=>!used.has(idea.id))};
 });
}
function travelEndpoint(endpoint,external,stops,at,externalId){
 if(endpoint===null)return null;
 if(externalId!==null)return external!==null&&same(external.city,endpoint.city)?externalId:null;
 return uniqueStop(stops,endpoint.city,stampDate(at));
}
function projectTravel(segment,id,stops,externalFrom,externalTo,unresolved,selections){
 if(segment===null)return null;
 const recommended=segment.recommended===null?null:{...segment.recommended,id:id+'-recommended'};
 const alternatives=numbered(segment.alternatives,id+'-alternative');
 const option=selections[id]===undefined?recommended:[recommended,...alternatives].find(o=>o?.id===selections[id]);
 const fromId=travelEndpoint(segment.from,externalFrom,stops,option?.departure, id==='outbound'?'origin':null);
 const toId=travelEndpoint(segment.to,externalTo,stops,option?.arrival,id==='return'?'return-city':null);
 if(fromId===null||toId===null)unresolved.push(finding('TRAVEL_LINK_UNRESOLVED',id));
 return {...segment,id,fromId,toId,recommended,alternatives,selectedOptionId:option?.id??null,selectedOption:option??null};
}
function projectStays(answer,conflicts,unresolved,selections){
 return numbered(answer.lodging,'stay').map(stay=>{
  const options=numbered(stay.options,stay.id+'-option'),selected=options.filter(o=>o.recommended);
  if(date(stay.checkIn)&&date(stay.checkOut)&&stay.checkOut<=stay.checkIn)conflicts.push(finding('LODGING_DATE_CONFLICT',stay.id));
  if(selected.length>1&&selections[stay.id]===undefined)unresolved.push(finding('LODGING_CHOICE_AMBIGUOUS',stay.id));
  return {...stay,options,selectedOptionId:selections[stay.id]??(selected.length===1?selected[0].id:null)};
 });
}
function toInstant(day,value){
 const instant=absolute(value),local=minute(value);
 if(instant!==null)return instant;
 if(local===null||!date(day.date)||!day.zone)return null;
 try{return Date.parse(localInstant(day.date,local,day.zone))}catch{return null}
}
function range(day,entry){
 const start=toInstant(day,entry.start),end=toInstant(day,entry.end);
 if(Number.isFinite(start)&&Number.isFinite(end))return {start,end,basis:'absolute'};
 const a=minute(entry.start),b=minute(entry.end);
 if(a!==null&&b!==null&&(!date(day.date)||!day.zone))return {start:a,end:b,basis:'local'};
 return null;
}
export {range as travelerEntryRange};
function scheduleReview(day,conflicts,unresolved){
 const prior=[];
 for(const entry of day.schedule){
  const span=range(day,entry);
  if(span===null){unresolved.push(finding('ENTRY_TIMING_UNRESOLVED',entry.id));continue}
  if(span.end<span.start){conflicts.push(finding('ENTRY_TIME_CONFLICT',entry.id));continue}
  const duration=(span.end-span.start)/(span.basis==='absolute'?60000:1);
  if(entry.durationMinutes!==null&&duration!==entry.durationMinutes)unresolved.push(finding('ENTRY_DURATION_UNRESOLVED',entry.id));
  if(prior.some(other=>other.basis!==span.basis))unresolved.push(finding('ENTRY_TIME_BASIS_UNRESOLVED',entry.id));
  if(prior.some(other=>other.basis===span.basis&&span.start<other.end&&span.end>other.start)){
   conflicts.push(finding('ENTRY_OVERLAP',entry.id));
  }
  prior.push(span);
 }
}
function travelReview(segment,conflicts,unresolved){
 if(!segment)return;
 const option=segment.selectedOption;
 const start=absolute(option?.departure),end=absolute(option?.arrival);
 if(start===null||end===null){unresolved.push(finding('TRAVEL_TIMING_UNRESOLVED',segment.id));return}
 if(end<start)conflicts.push(finding('TRAVEL_TIME_CONFLICT',segment.id));
 else if(option.durationMinutes!==null&&(end-start)/60000!==option.durationMinutes)unresolved.push(finding('TRAVEL_DURATION_UNRESOLVED',segment.id));
 // Alternatives are retained, not treated as simultaneous bookings.
}
function reviewTravelOrder(segments,conflicts,unresolved){
 let last=null;
 for(const segment of segments){
  if(!segment)continue;
  travelReview(segment,conflicts,unresolved);
  const start=absolute(segment.selectedOption?.departure),end=absolute(segment.selectedOption?.arrival);
  if(start!==null&&last!==null&&start<last)conflicts.push(finding('TRAVEL_ORDER_CONFLICT',segment.id));
  if(end!==null)last=last===null?end:Math.max(last,end);
 }
}
function localAt(instant,zone){
 try{
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
   hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
  return {date:parts.year+'-'+parts.month+'-'+parts.day,start:Number(parts.hour)*60+Number(parts.minute)};
 }catch{return null}
}
function appointmentSpan(day,entry,appointment){
 const startAt=absolute(entry.start),endAt=absolute(entry.end);
 // Explicit offset times can be projected to the appointment's known
 // zone, including on another calendar day. No inferred instant for HH:mm.
 if(startAt!==null&&appointment.zone!==null){
  const at=localAt(startAt,appointment.zone);
  if(at===null)return null;
  const duration=endAt===null?entry.durationMinutes:(endAt-startAt)/60000;
  return duration===null?null:{...at,duration};
 }
 if(appointment.zone!==day.zone||day.zone===null||minute(entry.start)===null)return null;
 const start=minute(entry.start),end=minute(entry.end);
 const duration=end===null?entry.durationMinutes:end-start;
 return duration===null?null:{date:day.date,start,duration};
}
function appointmentCandidates(days,appointment){
 const candidates=days.flatMap(day=>day.schedule.filter(entry=>entry.kind==='activity'&&same(entry.title,appointment.title)&&
   same(entry.place?.name,appointment.place)).map(entry=>({day,entry})));
 const dated=candidates.filter(item=>item.day.date===appointment.date);
 return dated.length?dated:candidates;
}
function protectedReview(days,appointments,conflicts,unresolved){
 for(const appointment of appointments){
  const candidates=appointmentCandidates(days,appointment);
  const id=appointment.id??null;
  if(candidates.length!==1){unresolved.push(finding('APPOINTMENT_UNRESOLVED',id));continue}
  const {day,entry}=candidates[0];
  if(date(day.date)&&date(appointment.date)&&day.date!==appointment.date){conflicts.push(finding('APPOINTMENT_DATE_CONFLICT',id));continue}
  const span=date(appointment.date)?appointmentSpan(day,entry,appointment):null;
  if(span===null){unresolved.push(finding('APPOINTMENT_TIMING_UNRESOLVED',id));continue}
  if(span.date!==appointment.date||span.start!==appointment.start||span.duration!==appointment.durationMinutes)conflicts.push(finding('APPOINTMENT_TIME_CONFLICT',id));
 }
}
function appointmentWindow(appointment){
 if(!date(appointment.date)||!appointment.zone||!Number.isInteger(appointment.start)||!Number.isInteger(appointment.durationMinutes))return null;
 try{
  const start=Date.parse(localInstant(appointment.date,appointment.start,appointment.zone));
  const finish=appointment.start+appointment.durationMinutes;
  const endDate=finish===1440?calendarDate(calendarDay(appointment.date)+1):appointment.date;
  const end=Date.parse(localInstant(endDate,finish===1440?0:finish,appointment.zone));
  return Number.isFinite(start)&&Number.isFinite(end)&&end>start?{start,end}:null;
 }catch{return null}
}
function protectedTravelReview(segments,appointments,conflicts,unresolved){
 for(const appointment of appointments){
  const span=appointmentWindow(appointment);
  if(span===null){unresolved.push(finding('APPOINTMENT_WINDOW_UNRESOLVED',appointment.id??null));continue}
  for(const segment of segments){
   if(!segment?.selectedOption)continue;
   const start=absolute(segment.selectedOption.departure),end=absolute(segment.selectedOption.arrival);
   const overlaps=start!==null&&end!==null&&end>=start&&start<span.end&&end>span.start;
   const departureInside=start!==null&&start>=span.start&&start<span.end;
   const arrivalInside=end!==null&&end>span.start&&end<span.end;
   if(overlaps||departureInside||arrivalInside){
    conflicts.push(finding('APPOINTMENT_TRAVEL_CONFLICT',appointment.id??null));break;
   }
  }
 }
}
const calendarDay=value=>Date.parse(value)/86400000;
const calendarDate=value=>new Date(value*86400000).toISOString().slice(0,10);
function coveredDates(days,segments,unresolved){
 const covered=new Set();
 for(const day of days){
  if(!date(day.date))continue;
  if(covered.has(day.date))unresolved.push(finding('DAY_DATE_DUPLICATE',day.id));
  covered.add(day.date);
 }
 // Known main travel dates are not missing local itineraries.
 for(const segment of segments){
  for(const value of [segment?.selectedOption?.departure,segment?.selectedOption?.arrival]){
   const day=stampDate(value);
   if(day!==null)covered.add(day);
  }
 }
 return covered;
}
function dayCoverage(answer,context,days,segments,unresolved){
 if(answer.question!==null)return;
 const first=date(context.startDate)?context.startDate:answer.period?.startDate;
 const last=date(context.endDate)?context.endDate:answer.period?.endDate;
 if(!date(first)||!date(last)||last<first){unresolved.push(finding('PERIOD_UNRESOLVED','period'));return}
 const covered=coveredDates(days,segments,unresolved);
 const end=calendarDay(last),present=[...covered].filter(d=>d>=first&&d<=last).map(value=>calendarDay(value)).sort((a,b)=>a-b);
 let cursor=calendarDay(first);
 for(const day of [...present,end+1]){
  if(day>cursor)unresolved.push(finding('DAY_COVERAGE_UNRESOLVED',calendarDate(cursor)+'/'+calendarDate(day-1)));
  cursor=day+1;
 }
 if(Number.isInteger(context.durationDays)&&calendarDay(last)-calendarDay(first)+1!==context.durationDays)unresolved.push(finding('PERIOD_DURATION_UNRESOLVED','period'));
 if(date(context.requestReferenceDate)&&first<context.requestReferenceDate)unresolved.push(finding('PERIOD_BEFORE_REQUEST','period'));
}
function departureReview(days,back,unresolved){
 const departure=absolute(back?.selectedOption?.departure),from=back?.from;
 if(departure===null||!from?.zone)return;
 const local=localAt(departure,from.zone);
 if(local===null)return;
 for(const day of days)if(same(day.city,from.city)&&date(day.date)&&day.date>local.date&&day.schedule.length){
  unresolved.push(finding('DAY_AFTER_DEPARTURE',day.id));
 }
}
function periodReview(answer,context,conflicts){
 if(context.origin&&answer.origin!==null&&!same(context.origin,answer.origin.city))conflicts.push(finding('TRAVELER_ORIGIN_CONFLICT','origin'));
 const back=context.travelerScenario?.returnCity;
 if(back&&answer.returnCity!==null&&!same(back,answer.returnCity.city))conflicts.push(finding('TRAVELER_RETURN_CONFLICT','return-city'));
 const period=answer.period;
 if(period===null)return;
 for(const key of ['startDate','endDate']){
  if(date(context[key])&&date(period[key])&&context[key]!==period[key])conflicts.push(finding('TRAVELER_DATE_CONFLICT',key));
 }
}
// Only a change to an existing option needs connection review. Exact
// same-place transfer evidence permits a timing comparison; no invented
// airport/check-in buffer or implicit schedule changes.
function reviewOptionTiming(day,entry,option,segment,conflicts,unresolved){
 const span=range(day,entry);
 if(span?.basis!=='absolute')return;
 const start=absolute(option.departure),end=absolute(option.arrival);
 const overlaps=start!==null&&end!==null&&start<span.end&&end>span.start;
 const beforeArrival=segment.id==='outbound'&&end!==null&&same(day.city,segment.to?.city)&&span.start<end;
 const afterDeparture=segment.id==='return'&&start!==null&&same(day.city,segment.from?.city)&&span.end>start;
 if(entry.kind!=='transport'){
  if(overlaps||beforeArrival||afterDeparture){
   if(entry.kind==='activity')conflicts.push(finding('SELECTED_TRAVEL_ACTIVITY_CONFLICT',entry.id));
   // Meals/rest/other entries may be possible onboard. Keep them visible
   // with an entry-specific warning, not a manufactured hard conflict.
   else unresolved.push(finding('SELECTED_TRAVEL_ENTRY_REVIEW',entry.id));
  }
  return;
 }
 const recommended=segment.recommended;
 const oldDeparture=absolute(recommended?.departure),oldArrival=absolute(recommended?.arrival);
 const departDate=stampDate(recommended?.departure),arrivalDate=stampDate(recommended?.arrival);
 if(day.date===departDate&&start!==null&&oldDeparture!==null&&span.end<=oldDeparture&&
  samePlace(entry.to,recommended?.departurePlace)&&samePlace(entry.to,option.departurePlace)&&span.end>=start){
  conflicts.push(finding('SELECTED_TRAVEL_TRANSFER_CONFLICT',segment.id));
 }
 if(day.date===arrivalDate&&end!==null&&oldArrival!==null&&span.start>=oldArrival&&
  samePlace(entry.from,recommended?.arrivalPlace)&&samePlace(entry.from,option.arrivalPlace)&&span.start<end){
  conflicts.push(finding('SELECTED_TRAVEL_TRANSFER_CONFLICT',segment.id));
 }
}
function reviewSelectedWindow(segment,context,conflicts,unresolved){
 const scenario=context.travelerScenario;
 const option=segment.selectedOption;
 const window=segment.id==='outbound'?scenario?.arrival:segment.id==='return'?scenario?.departure:null;
 const at=absolute(segment.id==='outbound'?option.arrival:option.departure);
 if(window&&(at===null||at<Date.parse(window.earliest)||at>Date.parse(window.latest))){
  (at===null?unresolved:conflicts).push(finding('SELECTED_TRAVEL_WINDOW_REVIEW',segment.id));
 }
 if(segment.id==='return'&&scenario?.returnArrivalDate){
  const arrival=absolute(option.arrival);
  const arrived=arrival===null?null:scenario.returnArrivalZone?localAt(arrival,scenario.returnArrivalZone)?.date??null:stampDate(option.arrival);
  if(arrived!==scenario.returnArrivalDate)(arrived===null?unresolved:conflicts).push(finding('SELECTED_TRAVEL_RETURN_DATE_REVIEW',segment.id));
 }
}
function reviewSelectedOptions(days,segments,lodging,selections,context,conflicts,unresolved){
 for(const segment of segments){
  const option=segment?.selectedOption;
  if(!option)continue;
  // A model recommendation outside the traveler window needs correction,
  // not a save dead end: the traveler can choose a valid option after saving.
  // Enforce the known mismatch on an explicit choice, and never downgrade
  // an independent protected-appointment or itinerary conflict.
  const chosen=selections[segment.id]!==undefined;
  reviewSelectedWindow(segment,context,chosen?conflicts:unresolved,unresolved);
  if(!chosen)continue;
  if(option.id!==segment.recommended?.id)unresolved.push(finding('SELECTED_TRAVEL_CONNECTION_REVIEW',segment.id));
  for(const day of days)for(const entry of day.schedule)reviewOptionTiming(day,entry,option,segment,conflicts,unresolved);
 }
 for(const stay of lodging){
  if(selections[stay.id]!==undefined&&!stay.options.some(o=>o.id===stay.selectedOptionId&&o.recommended)){
   unresolved.push(finding('SELECTED_LODGING_CONNECTION_REVIEW',stay.id));
  }
 }
}
export function projectTravelerAnswer(answer,context={},selections={},activityChanges={}){
 const original=structuredClone(validateTravelerAnswer(answer)),data=structuredClone(original),conflicts=[],unresolved=[];
 const stops=numbered(data.stops,'stop'),lodging=projectStays(data,conflicts,unresolved,selections);
 const days=groupDays(data,stops,lodging,unresolved,activityChanges);
 const outbound=projectTravel(data.outbound,'outbound',stops,data.origin,null,unresolved,selections);
 const intercity=data.intercity.map((s,i)=>projectTravel(s,'intercity-'+(i+1),stops,null,null,unresolved,selections));
 const back=projectTravel(data.return,'return',stops,null,data.returnCity,unresolved,selections);
 for(const day of days)scheduleReview(day,conflicts,unresolved);
 const segments=[outbound,...intercity,back],appointments=context.ownedAppointments??[];
 reviewTravelOrder(segments,conflicts,unresolved);
 protectedReview(days,appointments,conflicts,unresolved);
 protectedTravelReview(segments,appointments,conflicts,unresolved);
 dayCoverage(original,context,days,segments,unresolved);
 departureReview(days,back,unresolved);
 periodReview(original,context,conflicts);
 reviewSelectedOptions(days,segments,lodging,selections,context,conflicts,unresolved);
 const view={...data,stops,lodging,days,outbound,intercity,return:back};
 return {original,view:{...view,costSummary:travelerAnswerCost(view,context)},review:{conflicts,unresolved},selections:{...selections},activityChanges:structuredClone(activityChanges)};
}
