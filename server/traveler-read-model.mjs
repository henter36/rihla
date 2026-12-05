// Shared read projection: no writes, provider calls or invented evidence.
import {createHash} from 'node:crypto';
import {assess} from '../core/dist/engine.js';
import {projectTrip} from './trip-model.mjs';
import {bookingLinkProgress} from './booking-match.mjs';
const DAY=86400000;
const unknown=()=>({done:null,total:null});
function clock(zone,now){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)).map(v=>[v.type,v.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
const visits=d=>d.items.filter(a=>a.kind==='activity'||a.kind==='booking');
const actionId=(tripId,kind,dayId)=>'action:'+createHash('sha256').update(JSON.stringify([tripId,kind,dayId])).digest('hex');
const visitView=a=>a?{activityId:a.activityId,title:a.title,startMinute:a.start,endMinute:Math.min(1440,a.start+a.duration)}:null;
function tripPhase(days,times){
 if(!days.length)return 'none';
 const first=days[0],last=days.at(-1);
 if(times.get(first.id).date<first.date)return 'before';
 if(times.get(last.id).date>last.date)return 'after';
 return 'during';
}
function hasEnded(day,c){
 return day.date<c.date||day.date===c.date&&c.minute>=day.end;
}
function needsUpcomingReview(day,c,all){
 if(!all.length)return false;
 return day.items.some(i=>i.kind==='transition'&&i.status!=='historical_transition_not_rechecked'&&i.verified===false&&(day.date>c.date||i.arrivalDeadline>c.minute));
}
function dayActions(tripId,d,c,issues){
 if(hasEnded(d,c))return [];
 const items=[],all=visits(d);
 const push=(kind,priority,title,detail)=>items.push({id:actionId(tripId,kind,d.id),kind,title,detail,priority,urgency:null,target:{dayId:d.id}});
 if(issues.length)push('resolve_conflict',10,'راجع تعارضات الجدول','يوجد '+issues.length+' تعارض تخطيطي في اليوم.');
 if(!all.length)push('fill_gap',20,'استكمل برنامج اليوم','لا توجد زيارات مجدولة؛ يمكنك ترك اليوم حرًا أو مراجعة الخيارات.');
 if(needsUpcomingReview(d,c,all))push('review_route',30,'راجع انتقالات اليوم','لا تتوفر أدلة مسار حديثة محفوظة؛ أكد المحطات والوسيلة قبل الاعتماد.');
 return items;
}
function tripActions(trip,days,times,phase){
 if(phase==='after')return [];
 const issues=assess({...trip,routes:[]}).filter(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED');
 const items=days.flatMap(d=>dayActions(trip.id,d,times.get(d.id),issues.filter(i=>i.day===d.id)));
 // Stable sort preserves chronological day order within each priority.
 return items.sort((a,b)=>a.priority-b.priority);
}
function buildSummary(trip,days,phase,items){
 const first=days[0],last=days.at(-1),all=days.flatMap(visits);
 const zone=first&&days.every(d=>d.zone===first.zone)?first.zone:null;
 return {id:trip.id,revision:trip.revision,destination:trip.destination??null,phase,startDate:first?.date??null,endDate:last?.date??null,zone,travelers:trip.travelers?trip.travelers.adults+trip.travelers.children:null,travelerParty:trip.travelers??null,destinationCity:trip.destinationCity??null,destinationCountry:trip.destinationCountry??null,stages:{plan:{done:days.filter(d=>visits(d).length>0).length,total:days.length},book:unknown(),link:bookingLinkProgress(trip.bookingHistory),manage:{done:all.filter(a=>a.completed).length,total:all.length}},actionCount:items.length,image:null};
}
function checklistGroup(daysUntil){
 if(daysUntil>7)return 'before_trip';
 if(daysUntil>3)return 'this_week';
 return 'three_days_before';
}
function beforeView(first,times,items){
 const daysUntil=Math.round((Date.parse(first.date)-Date.parse(times.get(first.id).date))/DAY);
 const group=checklistGroup(daysUntil);
 return {daysUntil,departure:null,checklist:items.map(i=>({group,id:i.id,title:i.title,done:false,target:i.target}))};
}
function duringView(today,c){
 const available=visits(today).filter(a=>!a.completed);
 const current=available.find(a=>a.start<=c.minute&&a.start+a.duration>c.minute);
 const next=available.find(a=>a.start>c.minute);
 return {dayId:today.id,current:visitView(current),next:visitView(next),leaveAtMinute:null,leaveAtBasis:null,routeEvidence:null,suggestion:null,offline:false};
}
function buildNow(trip,days,times,phase,items,now){
 const result={tripId:trip.id,revision:trip.revision,phase,generatedAt:new Date(now).toISOString()};
 if(phase==='before')result.before=beforeView(days[0],times,items);
 if(phase==='during'){
  const today=days.find(d=>times.get(d.id).date===d.date);
  // Date gap: phase remains during but no day-specific object is fabricated.
  if(today)result.during=duringView(today,times.get(today.id));
 }
 return result;
}
export function travelerReadModel(trip,{now=Date.now(),model=projectTrip(trip)}={}){
 const days=model.days,times=new Map(days.map(d=>[d.id,clock(d.zone,now)]));
 const phase=tripPhase(days,times),items=tripActions(trip,days,times,phase);
 return {summary:buildSummary(trip,days,phase,items),actions:{tripId:trip.id,revision:trip.revision,items},now:buildNow(trip,days,times,phase,items,now)};
}
export function travelerSummaries(store,{now=Date.now()}={}){
 return {trips:store.list().map(t=>travelerReadModel(t,{now}).summary)};
}
