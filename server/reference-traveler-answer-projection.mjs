// #603: deterministic presentation projection. IDs here identify slots in
// this answer, not real-world places, bookings, or verified sources.
import {validateTravelerAnswer} from './reference-traveler-answer-read.mjs';
const clean=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():null;
const same=(a,b)=>Boolean(clean(a)&&clean(a)===clean(b));
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const literalTime=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const explicitTime=/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const minute=v=>typeof v==='string'&&literalTime.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3,5)):null;
function absolute(v){
 return typeof v==='string'&&explicitTime.test(v)&&date(v.slice(0,10))&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
}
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
 return a!==null&&b!==null&&same(a.name,b.name)&&
  ['address','city','country'].every(key=>!a[key]||!b[key]||same(a[key],b[key]));
}
function adjacentEndpoint(legPlace,neighbor,anchor,anchorId){
 const adjacent=neighbor?.place??(neighbor?.kind==='transport'?null:anchor);
 if(!samePlace(legPlace,adjacent))return null;
 return neighbor?.place?neighbor.id:anchorId;
}
function dayEntries(day,unresolved){
 const entries=numbered(day.schedule,day.id+'-entry');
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
function groupDays(answer,stops,stays,unresolved){
 return numbered(answer.days,'day').map(day=>{
  const stopId=uniqueStop(stops,day.city,day.date),lodgingId=lodgingLink(stays,day);
  if(stopId===null)unresolved.push(finding('DAY_STOP_UNRESOLVED',day.id));
  if(day.overnightCity!==null&&lodgingId===null)unresolved.push(finding('DAY_LODGING_UNRESOLVED',day.id));
  return {...day,stopId,lodgingId,schedule:dayEntries(day,unresolved),optionalIdeas:numbered(day.optionalIdeas,day.id+'-idea')};
 });
}
function travelEndpoint(endpoint,external,stops,at,externalId){
 if(endpoint===null)return null;
 if(externalId!==null)return external!==null&&same(external.city,endpoint.city)?externalId:null;
 return uniqueStop(stops,endpoint.city,stampDate(at));
}
function projectTravel(segment,id,stops,externalFrom,externalTo,unresolved){
 if(segment===null)return null;
 const option=segment.recommended;
 const fromId=travelEndpoint(segment.from,externalFrom,stops,option?.departure, id==='outbound'?'origin':null);
 const toId=travelEndpoint(segment.to,externalTo,stops,option?.arrival,id==='return'?'return-city':null);
 if(fromId===null||toId===null)unresolved.push(finding('TRAVEL_LINK_UNRESOLVED',id));
 return {...segment,id,fromId,toId,recommended:option===null?null:{...option,id:id+'-recommended'},
  alternatives:numbered(segment.alternatives,id+'-alternative')};
}
function projectStays(answer,conflicts,unresolved){
 return numbered(answer.lodging,'stay').map(stay=>{
  const options=numbered(stay.options,stay.id+'-option'),selected=options.filter(o=>o.recommended);
  if(date(stay.checkIn)&&date(stay.checkOut)&&stay.checkOut<=stay.checkIn)conflicts.push(finding('LODGING_DATE_CONFLICT',stay.id));
  if(selected.length>1)unresolved.push(finding('LODGING_CHOICE_AMBIGUOUS',stay.id));
  return {...stay,options,selectedOptionId:selected.length===1?selected[0].id:null};
 });
}
function range(entry){
 const start=absolute(entry.start),end=absolute(entry.end);
 if(start!==null&&end!==null)return {start,end,basis:'absolute'};
 const a=minute(entry.start),b=minute(entry.end);
 if(a!==null&&b!==null&&b>=a)return {start:a,end:b,basis:'local'};
 return null;
}
function scheduleReview(day,conflicts,unresolved){
 const prior=[];
 for(const entry of day.schedule){
  const span=range(entry);
  if(span===null){unresolved.push(finding('ENTRY_TIMING_UNRESOLVED',entry.id));continue}
  if(span.end<span.start){conflicts.push(finding('ENTRY_TIME_CONFLICT',entry.id));continue}
  if(prior.some(other=>other.basis===span.basis&&span.start<other.end&&span.end>other.start)){
   conflicts.push(finding('ENTRY_OVERLAP',entry.id));
  }
  prior.push(span);
 }
}
function travelReview(segment,conflicts,unresolved){
 if(!segment)return;
 const option=segment.recommended;
 const start=absolute(option?.departure),end=absolute(option?.arrival);
 if(start===null||end===null){unresolved.push(finding('TRAVEL_TIMING_UNRESOLVED',segment.id));return}
 if(end<start)conflicts.push(finding('TRAVEL_TIME_CONFLICT',segment.id));
 // Alternatives are retained, not treated as simultaneous bookings.
}
function reviewTravelOrder(segments,conflicts,unresolved){
 let last=null;
 for(const segment of segments){
  if(!segment)continue;
  travelReview(segment,conflicts,unresolved);
  const start=absolute(segment.recommended?.departure),end=absolute(segment.recommended?.arrival);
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
export function projectTravelerAnswer(answer,context={}){
 const original=structuredClone(validateTravelerAnswer(answer)),data=structuredClone(original),conflicts=[],unresolved=[];
 const stops=numbered(data.stops,'stop'),lodging=projectStays(data,conflicts,unresolved);
 const days=groupDays(data,stops,lodging,unresolved);
 const outbound=projectTravel(data.outbound,'outbound',stops,data.origin,null,unresolved);
 const intercity=data.intercity.map((s,i)=>projectTravel(s,'intercity-'+(i+1),stops,null,null,unresolved));
 const back=projectTravel(data.return,'return',stops,null,data.returnCity,unresolved);
 for(const day of days)scheduleReview(day,conflicts,unresolved);
 reviewTravelOrder([outbound,...intercity,back],conflicts,unresolved);
 protectedReview(days,context.ownedAppointments??[],conflicts,unresolved);
 periodReview(original,context,conflicts);
 return {original,view:{...data,stops,lodging,days,outbound,intercity,return:back},review:{conflicts,unresolved}};
}
