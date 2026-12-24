// A hotel is a place, not an occurrence. Each pause belongs to the incoming
// leg and the very next outgoing leg. Never key the route by the hotel id.
const {minutes}=require('./format.cjs');

const {excursionDay,overnightBase}=require('./excursion-route.cjs');
function nightBinding(j,day){
  const binding=j.dayBindings.find(b=>b.dayId===day.id);
  const base=overnightBase(excursionDay(j),day);
  return base && binding ? {...binding,stopId:base.id} : binding;
}
function boundHotel(j,day,id){
  const binding=nightBinding(j,day);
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
function previousDay(j,day){
  const days=j.referencePlan.days;
  return days[days.indexOf(day)-1];
}
function previousNight(j,day,group){
  const prev=previousDay(j,day);
  if(!prev || Date.parse(day.date)-Date.parse(prev.date)!==86400000)return false;
  const b=nightBinding(j,prev);
  return group.nights.includes(prev.date) && b!=null && b.stopId===group.stopId && b.lodgingGroupId===group.id;
}
function ordered(a,b){
  // Bounds for validation only. A missing clock stays missing on screen.
  const arrival=a.arriveAt===null && a.durationMinutes!==null?Date.parse(a.departAt)+a.durationMinutes*60000:Date.parse(a.arriveAt);
  const departure=b.departAt===null && b.durationMinutes!==null?Date.parse(b.arriveAt)-b.durationMinutes*60000:Date.parse(b.departAt);
  return !Number.isFinite(arrival)||!Number.isFinite(departure)||arrival<=departure;
}
function addStop(stops,j,day,a,b){
  if(!b || a.toId!==b.fromId || !ordered(a,b))return false;
  const id=a.toId;
  if(!id || id===day.id+':start'||id===day.id+':end')return false;
  if([...day.visits,...day.legs,...day.preliminaryOptions].some(item=>item.id===id))return false;
  const hotel=boundHotel(j,day,id);
  if(!hotel)return false;
  stops.set(a.id,{hotel,next:b});
  return true;
}
function fitsVisitGap(day,index,knownDuration){
  const prev=day.visits[index-1],next=day.visits[index];
  const earliest=prev?prev.start+prev.durationMinutes:day.start;
  return knownDuration<=(next?.start??day.end)-earliest;
}
function hotelStops(j,day){
  const stops=new Map();
  const anchors=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
  // Ordinary snapshots are read by revision even if their visit list changed.
  // Only a leg naming a lodging option needs the hotel occurrence checks.
  const ids=new Set(j.lodging.flatMap(g=>g.options.map(o=>o.id)));
  if(!day.legs.some(l=>ids.has(l.fromId)||ids.has(l.toId)))return stops;
  if(day.legs.some(l=>!l.id)||new Set(day.legs.map(l=>l.id)).size!==day.legs.length)return null;
  let index=0,from=anchors[0],duration=0;
  for(const [i,leg] of day.legs.entries()){
    if(index>=anchors.length-1 || from!==leg.fromId || from===leg.toId)return null;
    if(leg.durationMinutes!==null)duration+=leg.durationMinutes;
    from=leg.toId;
    if(from!==anchors[index+1]){
      if(!addStop(stops,j,day,leg,day.legs[i+1]))return null;
      continue;
    }
    if(!fitsVisitGap(day,index,duration))return null;
    duration=0;
    index++;
  }
  return index===anchors.length-1?stops:null;
}
function pauseLabel({hotel,next},arrival,localTime,day){
  const start=localTime(arrival,day)?.clock,end=localTime(next.departAt,day)?.clock;
  const duration=(Date.parse(next.departAt)-Date.parse(arrival))/60000;
  return ['توقف في '+hotel.name,start?'من '+start:'وقت الوصول غير محدد',
    end?'إلى '+end:'وقت المغادرة غير محدد',start&&end?minutes(duration):null].filter(Boolean).join(' · ');
}
// A checkout reference points back to the last occupied night. It never
// supplies a night, price, alternative, transport time or new stop.
function checkoutHotel(j,day){
  if(j?.version!==2)return null;
  const binding=j.dayBindings.find(b=>b.dayId===day.id);
  if(!binding || binding.stopId==='origin')return null;
  const stop=j.stops.find(s=>s.id===binding.stopId);
  if(stop?.departureDate!==day.date)return null;
  // A checkout day may have no lodging binding. Only an explicit visit to
  // the selected hotel after returning to the base can identify that stay.
  const pauses=binding.lodgingGroupId===null?hotelStops(j,day):null;
  const groups=binding.lodgingGroupId===null
    ? j.lodging.filter(g=>g.stopId===binding.stopId && day.legs.some(l=>pauses?.get(l.id)?.hotel.id===g.chosenOptionId))
    : j.lodging.filter(g=>g.id===binding.lodgingGroupId);
  if(groups.length!==1)return null;
  const [group]=groups;
  if(!group.chosenOptionId||!previousNight(j,day,group)||group.nights.some(n=>n>=day.date))return null;
  const hotel=boundHotel(j,day,group.chosenOptionId);
  if(hotel && day.legs.some(l=>l.toId===hotel.id||l.fromId===hotel.id))return hotel;
  const place=day.startPlace;
  if(!hotel||!place?.name?.trim()||place.name.trim()!==hotel.name.trim())return null;
  if(place.address?.trim()&&hotel.address?.trim()&&place.address.trim()!==hotel.address.trim())return null;
  return hotel;
}
module.exports={hotelStops,pauseLabel,checkoutHotel};
