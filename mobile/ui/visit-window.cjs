// A local timing comparison only. Never submits an edit or mutates the saved plan.
const {clock,minutes}=require('./format.cjs');

function flexibleVisit(day,id){
  const matches=day?.visits?.filter(v=>v.id===id);
  if(matches?.length!==1)return null;
  const v=matches[0];
  if(v.kind!=='place'||v.protectedActivityId!=null||v.bookingId!=null)return null;
  return Number.isInteger(v.start)&&Number.isInteger(v.durationMinutes)&&v.durationMinutes>0?v:null;
}
function transit(day,from,to){
  const matches=day.legs.filter(l=>l.fromId===from&&l.toId===to);
  const leg=matches[0];
  if(matches.length!==1||leg.status==='unverified')return null;
  return Number.isInteger(leg.durationMinutes)&&leg.durationMinutes>=0?leg.durationMinutes:null;
}
function bounds(day,v){
  const i=day.visits.indexOf(v);
  const prev=day.visits[i-1],next=day.visits[i+1];
  const incoming=transit(day,prev?.id??day.id+':start',v.id);
  const outgoing=transit(day,v.id,next?.id??day.id+':end');
  const before=prev?prev.start+prev.durationMinutes:day.start;
  const after=next?next.start:day.end;
  if(![incoming,outgoing,before,after].every(value=>Number.isInteger(value)))return null;
  return {earliest:before+incoming,outgoing,after,target:next?.title??'نهاية اليوم'};
}
function parseTime(value){
  if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
  return Number(value.slice(0,2))*60+Number(value.slice(3));
}
const time=m=>'\u2066'+clock(m)+'\u2069';
function previewVisit(day,id,value){
  const v=flexibleVisit(day,id);
  const start=parseTime(value);
  if(!v||start===null)return {error:'تعذرت معاينة هذا الوقت.'};
  if(start===v.start)return {error:'اختر وقتًا مختلفًا عن الوقت الحالي.'};
  const b=bounds(day,v);
  if(!b)return {error:'مدة الانتقال غير معروفة. لا يمكن تقدير الوصول.'};
  if(start<b.earliest)return {error:'أبكر وصول وفق البرنامج هو '+time(b.earliest)+'.'};
  const end=start+v.durationMinutes;
  const arrival=end+b.outgoing;
  if(arrival>b.after)return {error:'ستتأخر عن '+b.target+' بمقدار '+minutes(arrival-b.after,true)+'. اختر وقتًا أبكر.'};
  return {from:time(v.start),to:time(start),end:time(end),arrival:time(arrival),
    target:b.target,travel:minutes(b.outgoing),gap:b.after-arrival,
    outsideHours:(v.openingStart!=null&&start<v.openingStart)||(v.openingEnd!=null&&end>v.openingEnd)};
}
module.exports={flexibleVisit,previewVisit};
