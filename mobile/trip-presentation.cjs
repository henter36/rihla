// Pure presentation helpers; never infer confirmation from a schedule.
function localClock(zone,now=Date.now()){
 try{
  const f=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const p=Object.fromEntries(f.formatToParts(new Date(now)).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,minute:Number(p.hour)*60+Number(p.minute)};
 }catch{return null}
}
const visits=d=>d.items.filter(x=>x.kind==='activity'||x.kind==='booking');
function selectDay(model,preferred,now=Date.now()){
 if(!model?.days?.length)return null;
 return model.days.find(d=>d.id===preferred)??model.days.find(d=>localClock(d.zone,now)?.date===d.date)??model.days[0];
}
function nowView(day,now=Date.now()){
 const clock=localClock(day.zone,now);
 if(!clock)return {status:'clock_unknown',current:null,next:null,transition:null};
 const all=visits(day).filter(a=>!a.completed);
 if(clock.date>day.date)return {status:'past_day',current:null,next:null,transition:null};
 const today=clock.date===day.date;
 const current=today?all.find(a=>a.start<=clock.minute&&a.start+a.duration>clock.minute)??null:null;
 const next=all.find(a=>!today||a.start>clock.minute)??null;
 const transition=next?day.items.find(i=>i.kind==='transition'&&i.toItemId===next.id)??null:day.items.find(i=>i.kind==='transition'&&i.toItemId==='$end')??null;
 return {status:!today?'future_day':current?'scheduled_now':next?'scheduled_next':clock.minute<day.end?'return_window':'day_ended',current,next,transition:today&&clock.minute>=day.end?null:transition,minute:clock.minute};
}
function parseTime(s){
 if(typeof s!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))return null;
 return Number(s.slice(0,2))*60+Number(s.slice(3));
}
function routeSelection(template){
 return {tripId:template.tripId,baseRevision:template.baseRevision,fingerprint:template.fingerprint,days:template.days.map(d=>({dayId:d.dayId,date:d.date,zone:d.zone,stops:d.stops.map(s=>({id:s.id,label:s.label,placeId:'',confirmed:false})),legs:d.legs.map(l=>({...l}))}))};
}
function selectionReady(s){
 return !!s?.days?.length&&s.days.every(d=>d.stops.every(x=>x.confirmed===true&&/^[A-Za-z0-9_-]{1,256}$/.test(x.placeId))&&d.legs.every(l=>['walk','transit'].includes(l.mode)));
}
function changedStop(s,day,index,value,confirmed=false){
 return {...s,days:s.days.map((d,i)=>i!==day?d:{...d,stops:d.stops.map((x,j)=>j!==index?x:{...x,placeId:value,confirmed})})};
}
module.exports={localClock,selectDay,nowView,parseTime,routeSelection,selectionReady,changedStop};
