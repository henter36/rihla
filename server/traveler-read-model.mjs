// A shared read projection for saved trips. No writes, provider calls,
// location requests, or promotion of user observations to confirmations.
import {createHash} from 'node:crypto';
import {assess} from '../core/dist/engine.js';
import {projectTrip} from './trip-model.mjs';
const DAY=86400000;
const unknown=()=>({done:null,total:null});
function clock(zone,now){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(now)).map(v=>[v.type,v.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
}
const visits=d=>d.items.filter(a=>a.kind==='activity'||a.kind==='booking');
const actionId=(tripId,kind,dayId)=>'action:'+createHash('sha256').update(JSON.stringify([tripId,kind,dayId])).digest('hex');
const visitView=a=>a?{activityId:a.activityId,title:a.title,startMinute:a.start,endMinute:Math.min(1440,a.start+a.duration)}:null;
export function travelerReadModel(trip,{now=Date.now(),model=projectTrip(trip)}={}){
 const days=model.days,first=days[0],last=days.at(-1),times=new Map(days.map(d=>[d.id,clock(d.zone,now)]));
 const today=days.find(d=>times.get(d.id).date===d.date);
 // A calendar day remains part of the trip even after the last activity.
 // Trips with date gaps have no invented day or activity.
 const phase=!first?'none':times.get(first.id).date<first.date?'before':times.get(last.id).date>last.date?'after':'during';
 const items=[];
 const push=(kind,day,priority,title,detail)=>items.push({id:actionId(trip.id,kind,day.id),kind,title,detail,priority,urgency:null,target:{dayId:day.id}});
 // Legacy travel estimates are not current evidence. Diagnose structural
 // constraints without treating a stored route duration as current truth.
 const structural=assess({...trip,routes:[]}).filter(i=>i.blocking&&i.code!=='ROUTE_UNVERIFIED');
 if(phase!=='after')for(const d of days){
  const c=times.get(d.id);
  if(d.date<c.date||d.date===c.date&&c.minute>=d.end)continue;
  const all=visits(d),pending=all.filter(a=>!a.completed);
  const issues=structural.filter(i=>i.day===d.id);
  if(issues.length)push('resolve_conflict',d,10,'راجع تعارضات الجدول','يوجد '+issues.length+' تعارض تخطيطي في اليوم.');
  if(!all.length)push('fill_gap',d,20,'استكمل برنامج اليوم','لا توجد زيارات مجدولة؛ يمكنك ترك اليوم حرًا أو مراجعة الخيارات.');
  // An unfinished day with at least one still-relevant transition needs
  // review, even when two station labels match. No route evidence stored.
  const upcoming=d.items.some(i=>i.kind==='transition'&&i.status!=='historical_transition_not_rechecked'&&i.verified===false&&(d.date>c.date||i.arrivalDeadline>c.minute));
  if(upcoming&&(pending.some(a=>d.date>c.date||a.start+a.duration>c.minute)||all.length&&d.end>c.minute))push('review_route',d,30,'راجع انتقالات اليوم','لا تتوفر أدلة مسار حديثة محفوظة؛ أكد المحطات والوسيلة قبل الاعتماد.');
 }
 items.sort((a,b)=>a.priority-b.priority||days.findIndex(d=>d.id===a.target.dayId)-days.findIndex(d=>d.id===b.target.dayId));
 const all=days.flatMap(visits);
 const summary={id:trip.id,revision:trip.revision,destination:null,phase,startDate:first?.date??null,endDate:last?.date??null,zone:first&&days.every(d=>d.zone===first.zone)?first.zone:null,travelers:null,stages:{plan:{done:days.filter(d=>visits(d).length>0).length,total:days.length},book:unknown(),link:unknown(),manage:{done:all.filter(a=>a.completed).length,total:all.length}},actionCount:items.length,image:null};
 const actions={tripId:trip.id,revision:trip.revision,items};
 const nowView={tripId:trip.id,revision:trip.revision,phase,generatedAt:new Date(now).toISOString()};
 if(phase==='before'){
  const daysUntil=Math.round((Date.parse(first.date)-Date.parse(times.get(first.id).date))/DAY);
  nowView.before={daysUntil,departure:null,checklist:items.map(i=>({group:daysUntil>3?'this_week':'three_days_before',id:i.id,title:i.title,done:false,target:i.target}))};
 }
 if(phase==='during'&&today){
  const c=times.get(today.id),available=visits(today).filter(a=>!a.completed);
  const current=available.find(a=>a.start<=c.minute&&a.start+a.duration>c.minute),next=available.find(a=>a.start>c.minute);
  nowView.during={dayId:today.id,current:visitView(current),next:visitView(next),leaveAtMinute:null,leaveAtBasis:null,routeEvidence:null,suggestion:null,offline:false};
 }
 return {summary,actions,now:nowView};
}
export function travelerSummaries(store,{now=Date.now()}={}){
 // Uses the same owner-scoped store interface as GET /trips. Avoid
 // additional reads for each list row; derive from each returned snapshot.
 return {trips:store.list().map(t=>travelerReadModel(t,{now}).summary)};
}
