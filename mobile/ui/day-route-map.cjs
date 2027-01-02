const {clock}=require('./format.cjs');
// A view of the existing schedule. Never infer a route between adjacent activities.
const modes=['car','walk','transit'];
function minutes(value){
 if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
 return Number(value.slice(0,2))*60+Number(value.slice(3));
}
function routeRows(day){
 return day.schedule.map((entry,index)=>{
  const {id,title,start,end}=entry;
  if(entry.kind!=='transport')return {id,title,start,end};
  const from=entry.from?.name?.trim(),to=entry.to?.name?.trim();
  return {id,title,start,end,leg:true,from,to,mode:entry.mode,
   next:day.schedule[index+1]?.start,previous:day.schedule[index-1]?.end};
 });
}
// Test-build transport. Values exercise the UI only, never attached to a plan.
function demoRoute({mode}){
 const values={car:[12,3200],walk:[42,2900],transit:[24,3500]};
 const [durationMinutes,distanceMeters]=values[mode];
 return {durationMinutes,distanceMeters,basis:'simulation'};
}
function bounds(row){
 const start=minutes(row.start),end=minutes(row.end),next=minutes(row.next);
 const previous=minutes(row.previous);
 if(start===null||(previous!==null&&previous>start))return null;
 if(end!==null&&end<=start)return null;
 if(next!==null&&next<start)return null;
 return {start,end,next};
}
function windowFor(row){
 const times=bounds(row);
 if(!times||times.end===null)return null;
 return Math.min(times.end,times.next??times.end)-times.start;
}
// Wall-clock preview only. A blank boundary never supplies an implied deadline.
function estimate(row,raw){
 const digits=raw.trim().replace(/[٠-٩]/g,n=>'٠١٢٣٤٥٦٧٨٩'.indexOf(n))
  .replace(/[۰-۹]/g,n=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(n));
 if(!digits)return null;
 const duration=Number(digits);
 if(!/^\d+$/.test(digits)||!Number.isSafeInteger(duration)||duration<=0)return {error:'invalid'};
 const times=bounds(row);
 if(!times)return {error:'unknown'};
 const at=times.start+duration;
 if(at>=1440)return {error:'overnight'};
 const margin=limit=>limit===null?null:limit-at;
 return {arrival:clock(at),legMargin:margin(times.end),nextMargin:margin(times.next)};
}
function compareLeg(row,transport){
 if(!row?.leg||!row.from||!row.to||!transport)return [];
 const window=windowFor(row);
 return modes.map(mode=>{
  const route=transport({mode,origin:row.from,destination:row.to,departureTime:row.start});
  const duration=route?.durationMinutes;
  if(!Number.isSafeInteger(duration)||duration<=0)return {mode,available:false};
  const distance=route.distanceMeters;
  const excess=window===null?null:Math.max(0,duration-window);
  const at=minutes(row.start)+duration;
  const arrival=excess===0?clock(at):null;
  return {mode,duration,arrival,meters:Number.isSafeInteger(distance)&&distance>=0?distance:null,excess,available:true};
 });
}
module.exports={estimate,routeRows,compareLeg,demoRoute};
