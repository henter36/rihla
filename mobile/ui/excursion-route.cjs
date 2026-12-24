function localTime(stamp,place) {
  if (!stamp || !place?.zone) return null;
  try {
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:place.zone,year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(stamp));
    const {year,month,day,hour,minute}=Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return {minute:Number(hour)*60+Number(minute),date:year+'-'+month+'-'+day,clock:'⁦'+hour+':'+minute+'⁩'};
  } catch {return null;}
}
// Two stops, with an explicit return to the base before leaving for home.
// Only this shape may use a different city for the night of a visit.
function excursionDay(j) {
  const general=j.version==='synthetic-rehearsal';
  if (j.stops.length!==2 || (!general&&j.travelSegments?.length!==4)) return null;
  const [base,away]=j.stops;
  if (!base?.id || !away?.id || !away.arrivalDate || !base.zone || base.zone!==away.zone) return null;
  const date=away.arrivalDate;
  if (date!==away.departureDate || !(base.arrivalDate<=date && date<base.departureDate)) return null;
  const day=j.referencePlan.days.find(d=>d?.date===date&&d.city===away.city);
  if (!day || day.zone!==away.zone || day.city!==away.city) return null;
  if (!j.dayBindings.some(b=>b!=null && b.dayId===day.id && b.stopId===away.id)) return null;
  if(general){
    const [out,back]=j.intercity;
    if(j.intercity.length!==2||j.outbound?.stopId!==base.id||j.return?.stopId!==base.id)return null;
    if(out?.role!=='intercity'||back?.role!=='intercity'||out.fromStopId!==base.id||out.toStopId!==away.id||
      back.fromStopId!==away.id||back.toStopId!==base.id)return null;
    return {base,away,day,out,back};
  }
  return excursionRoute(j,base,away,date) ? {day,base} : null;
}
function excursionRoute(j,base,away,date) {
  const ids=['origin',base.id,away.id,base.id,'origin'];
  const order=['outbound','intercity','intercity','return'];
  if (!j.travelSegments.every((s,i)=>s?.role===order[i] && s?.fromStopId===ids[i] && s?.toStopId===ids[i+1])) return false;
  const stamps=j.travelSegments.slice(1,3).flatMap(s=>[s.departAt,s.arriveAt]).filter(t=>t!=null);
  return stamps.every((t,i)=>localTime(t,base)?.date===date && (i===0 || Date.parse(t)>=Date.parse(stamps[i-1])));
}
function overnightBase(trip,day) {
  if (!trip || trip.day!==day) return null;
  return trip.base;
}

// A visit-only window starts after the outward segment and ends before
// the return. A full window connects to four distinct segment endpoints.
function stationRows(day,out,back){
  const [first,...rest]=day.legs,last=rest.pop();
  if(!first || !last || rest.length!==day.visits.length+1)return null;
  const start=day.id+':start',end=day.id+':end';
  if(first.fromId!==start || first.toId!==out.id+':from')return null;
  if(last.fromId!==back.id+':to' || last.toId!==end)return null;
  const ids=[out.id+':to',...day.visits.map(v=>v.id),back.id+':from'];
  const keys=[...ids,start,end,first.toId,last.fromId,...day.legs.map(l=>l.id)];
  if(!out.id || !back.id || !keys.every(Boolean) || new Set(keys).size!==keys.length)return null;
  const rows=[{leg:first,to:out.fromPlace.name},{segment:out}];
  for(const [i,leg] of rest.entries()){
    if(leg.fromId!==ids[i] || leg.toId!==ids[i+1])return null;
    rows.push({leg,from:i===0?out.toPlace.name:null,to:i===rest.length-1?back.fromPlace.name:null});
    if(day.visits[i])rows.push({visit:day.visits[i]});
  }
  return [...rows,{segment:back},{leg:last,from:back.toPlace.name}];
}
function minute(stamp,day){
  if(stamp==null)return null;
  const time=localTime(stamp,day);
  return time?.date===day.date?time.minute:Number.NaN;
}
// Bounds test feasibility only. They are never returned as traveler times.
function fitsWindow(rows,day){
  let earliest=day.start;
  for(const {visit,leg,segment} of rows){
    const row=visit??leg??segment;
    const start=visit?visit.start:minute(row.departAt,day);
    const end=visit?null:minute(row.arriveAt,day);
    if(Number.isNaN(start) || (start!==null && start<earliest))return false;
    earliest=start??earliest;
    if(row.durationMinutes!=null)earliest+=row.durationMinutes;
    if(Number.isNaN(end) || (end!==null && end<earliest))return false;
    earliest=end??earliest;
  }
  return earliest<=day.end;
}
function excursionWindow(j,day){
  const [,out,back]=j.travelSegments;
  if(day.legs.length<=day.visits.length+1){
    const ids=[day.id+':start',...day.visits.map(v=>v.id),day.id+':end'];
    if(day.legs.length && (day.legs.length!==ids.length-1 ||
      day.legs.some((l,i)=>l.fromId!==ids[i] || l.toId!==ids[i+1])))return null;
    const arrival=minute(out.arriveAt,day),departure=minute(back.departAt,day);
    if((arrival!==null && arrival>day.start) || (departure!==null && departure<day.end))return null;
    return {label:'نطاق الزيارات'};
  }
  const rows=stationRows(day,out,back);
  return rows && fitsWindow(rows,day)?{label:'نطاق اليوم الكامل',rows}:null;
}
module.exports={localTime,excursionDay,overnightBase,excursionWindow};
