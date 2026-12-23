// A hotel is a place, not an occurrence. Each pause belongs to the incoming
// leg and the very next outgoing leg. Never key the route by the hotel id.
const {minutes}=require('./format.cjs');

function boundHotel(j,day,id){
  const binding=j.dayBindings.find(b=>b.dayId===day.id);
  if(!binding || binding.stopId==='origin')return null;
  const groups=j.lodging.filter(g=>g.chosenOptionId===id && g.stopId===binding.stopId);
  if(groups.length!==1)return null;
  const [group]=groups;
  const tonight=group.id===binding.lodgingGroupId && group.nights.includes(day.date);
  if(!tonight && !previousNight(j,day,group))return null;
  const options=j.lodging.flatMap(g=>g.options).filter(o=>o.id===id);
  if(options.length!==1 || !group.options.includes(options[0]))return null;
  return options[0];
}
function previousNight(j,day,group){
  const days=j.referencePlan.days,prev=days[days.indexOf(day)-1];
  const stop=j.stops.find(s=>s.id===group.stopId);
  if(stop?.departureDate!==day.date)return false;
  if(!prev || Date.parse(day.date)-Date.parse(prev.date)!==86400000)return false;
  return group.nights.includes(prev.date) && j.dayBindings.some(b=>b.dayId===prev.id && b.lodgingGroupId===group.id);
}
function fits(day,index,a,b){
  const prev=day.visits[index-1],next=day.visits[index];
  const earliest=prev?prev.start+prev.durationMinutes:day.start;
  if(a.durationMinutes+b.durationMinutes>(next?.start??day.end)-earliest)return false;
  // Bounds for validation only. A missing clock stays missing on screen.
  const arrival=a.arriveAt===null?Date.parse(a.departAt)+a.durationMinutes*60000:Date.parse(a.arriveAt);
  const departure=b.departAt===null?Date.parse(b.arriveAt)-b.durationMinutes*60000:Date.parse(b.departAt);
  return !Number.isFinite(arrival)||!Number.isFinite(departure)||arrival<=departure;
}
function pairedStop(j,day,index,a,b,target){
  if(!b || a.toId!==b.fromId || b.toId!==target || !a.toId)return null;
  const id=a.toId;
  if(id===day.id+':start'||id===day.id+':end')return null;
  if([...day.visits,...day.legs,...day.preliminaryOptions].some(item=>item.id===id))return null;
  return fits(day,index,a,b)?boundHotel(j,day,id):null;
}
function hotelStops(j,day){
  const stops=new Map();
  const anchors=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
  // Ordinary snapshots are read by revision even if their visit list changed.
  // Only a leg naming a lodging option needs the hotel occurrence checks.
  const ids=new Set(j.lodging.flatMap(g=>g.options.map(o=>o.id)));
  if(!day.legs.some(l=>ids.has(l.fromId)||ids.has(l.toId)))return stops;
  if(day.legs.some(l=>!l.id)||new Set(day.legs.map(l=>l.id)).size!==day.legs.length)return null;
  let cursor=0;
  for(let i=0;i<anchors.length-1;i++){
    const a=day.legs[cursor++],target=anchors[i+1];
    if(!a || a.fromId!==anchors[i])return null;
    if(a.toId===target)continue;
    const b=day.legs[cursor++];
    const hotel=pairedStop(j,day,i,a,b,target);
    if(!hotel)return null;
    stops.set(a.id,{hotel,next:b});
  }
  return cursor===day.legs.length?stops:null;
}
function pauseLabel({hotel,next},arrival,localTime,day){
  const start=localTime(arrival,day)?.clock,end=localTime(next.departAt,day)?.clock;
  const duration=(Date.parse(next.departAt)-Date.parse(arrival))/60000;
  return ['توقف في '+hotel.name,start?'من '+start:'وقت الوصول غير محدد',
    end?'إلى '+end:'وقت المغادرة غير محدد',start&&end?minutes(duration):null].filter(Boolean).join(' · ');
}
module.exports={hotelStops,pauseLabel};
