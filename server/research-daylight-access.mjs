// Only explicitly published public daylight access, not a guess from a park name.
import {daylightWindow} from './research-daylight.mjs';
import {daysIn,minute} from './research-calendar.mjs';
import {registeredSourceScope} from './research-source-coverage.mjs';
function sameSource(a,b){
 return a.url===b.url&&a.sha256===b.sha256&&a.retrievedAt===b.retrievedAt&&a.evidence===b.evidence;
}
function publishedEntrance(fields,registry,destination){
 for(const f of fields){
  if(f.field!=='daylightAccess'||f.value!==true||!f.sha256||!f.retrievedAt)continue;
  const scope=registeredSourceScope(registry,destination,f.url);
  if(!['organizers','local_institutions'].includes(scope?.category))continue;
  const point=fields.find(x=>x.field==='reportedAccessCoordinates'&&sameSource(f,x));
  if(point)return point.value;
 }
 return null;
}
function availableDay(card,date,allowed){
 const cal=card.calendar;
 return allowed(date)&&!cal.excludedDates?.includes(date)&&(!cal.dateFrom||date>=cal.dateFrom)&&(!cal.dateTo||date<=cal.dateTo)&&
 (cal.type!=='daily'||cal.eligibleDates?.includes(date));
}
function eligible(card,fields){
 const cal=card.calendar;
 return card.kind==='place'&&['unknown','daily'].includes(cal?.type)&&Number.isInteger(cal.visitMinutes)&&cal.visitMinutes>0&&!cal.exceptionCheckPending&&!cal.openingStart&&!cal.openingEnd&&!fields.some(f=>f.field==='openingHours'||f.field==='placeAccess'&&f.value==='restricted_access_reported');
}
const hhmm=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
export function daylightAccessPlan(card,fields,{input,planning,registry,allowed}){
 if(!registry||!eligible(card,fields))return null;
 const point=publishedEntrance(fields,registry,input.destination);
 if(!point)return null;
 const dateWindows={};
 for(const date of daysIn(input)){
  if(!availableDay(card,date,allowed))continue;
  const w=daylightWindow(date,point,planning.zone);
  if(!w)continue;
  const lo=Math.max(planning.start,minute(w.start)),hi=Math.min(planning.end,minute(w.end));
  if(hi-lo>=card.calendar.visitMinutes)dateWindows[date]={start:hhmm(lo),end:hhmm(hi)};
 }
 const dates=Object.keys(dateWindows),first=dateWindows[dates[0]];
 if(!first)return null;
 return {...card,planningWindowBasis:'daylight_estimate',planningEntrance:point,calendar:{...card.calendar,type:'range',eligibleDates:dates,dateWindows,openingStart:first.start,openingEnd:first.end,exceptionCheckPending:false,warnings:[]}};
}
export function daylightPlanNote(records,trip){
 const ids=new Set((records??[]).filter(c=>c.planningWindowBasis==='daylight_estimate').map(c=>c.id));
 const count=(trip?.days??[]).flatMap(d=>d.activities??[]).filter(a=>ids.has(a.id)).length;
 return count?' '+count+' زيارة ضمن تقدير ضوء النهار بناءً على دخول عام نهاري منشور؛ لا تمثل ساعات تشغيل مؤكدة أو ضمان الوصول.':'';
}
