// Intersect only flexible, date-scoped observations of the same venue.
// Never infer an exact session from opening hours or widen a reviewed window.
import {minute} from './research-calendar.mjs';
const norm=x=>String(x??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
const sameSection=(a,b)=>a.url===b.url&&a.page===b.page&&a.matchedName===b.matchedName&&
 (a.evidence.startsWith(b.evidence+'\n')||b.evidence.startsWith(a.evidence+'\n')||a.evidence===b.evidence);
function scoped(field,fields,place,date){
 const rows=fields.filter(x=>sameSection(field,x));
 const venues=rows.filter(x=>x.field==='venue');
 if(!venues.length||venues.some(x=>norm(x.value)!==norm(place)))return false;
 const dated=rows.filter(x=>['specificDate','weeklyRecurrence','dateRange'].includes(x.field));
 return dated.length>0&&dated.every(x=>{
  if(x.field==='specificDate')return x.value===date;
  if(x.field==='weeklyRecurrence')return x.value.includes(new Date(date+'T12:00:00Z').getUTCDay());
  return date>=x.value.from&&date<=x.value.to;
 });
}
export function reviewedVisitWindow(plan,fields,date){
 const cal=plan.calendar,w=cal.dateWindows?.[date]??{start:cal.openingStart,end:cal.openingEnd};
 const hours=fields.filter(x=>x.field==='openingHours');
 const entries=fields.filter(x=>x.field==='lastEntry');
 const exact=hours.every(x=>x.value.start===w.start&&x.value.end===w.end);
 if(exact&&!entries.length)return w;
 if(!['range','weekly','daily'].includes(cal.type)||plan.planningWindowBasis==='daylight_estimate'||plan.identity?.sessions?.length||!Number.isSafeInteger(cal.visitMinutes)||cal.visitMinutes<=0)return null;
 if(![...hours,...entries].every(x=>scoped(x,fields,plan.place,date)))return null;
 const starts=[w.start,...hours.map(x=>x.value.start)].map(minute);
 const ends=[w.end,...hours.map(x=>x.value.end)].map(minute);
 const cutoffs=entries.map(x=>minute(x.value));
 if([...starts,...ends,...cutoffs].includes(null))return null;
 const start=Math.max(...starts),end=Math.min(...ends,...cutoffs.map(x=>x+cal.visitMinutes));
 return end-start>=cal.visitMinutes?{start:hhmm(start),end:hhmm(end)}:null;
}
