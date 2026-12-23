// ReferenceWholeJourneyV2Proposed is separate from a bare version-2 day plan.
// Only V2 can carry explicit null clocks alongside a known local transfer.
// A missing field is not a declared unknown. No times are derived from day bounds.
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;
function validClock(value) {
  return value===null || (typeof value==='string' && timestamp.test(value) && Number.isFinite(Date.parse(value)));
}
function displayableLeg(leg) {
  return leg!=null && Boolean(leg.mode) && Number.isSafeInteger(leg.durationMinutes) && leg.durationMinutes>=0 &&
    validClock(leg.departAt) && validClock(leg.arriveAt);
}
function displayableDay(day) {
  return Array.isArray(day?.legs) && day.legs.every(leg=>displayableLeg(leg));
}
function completionNotice(j) {
  const pending=l=>l.departAt===null || l.arriveAt===null;
  if (j?.version!==2 || !(j.travelSegments.some(leg=>pending(leg)) || j.referencePlan.days.some(d=>d.legs.some(leg=>pending(leg))))) return null;
  return 'خطة تحتاج استكمالًا. بعض أوقات التنقل غير محددة. تحقّق منها قبل الاعتماد على الجدول.';
}
function legWindow(leg,day) {
  if (!day) return null;
  const display=stamp=>{
    const time=localTime(stamp,day);
    return time?.date===day.date ? time.clock : localLabel(time);
  };
  const depart=display(leg.departAt),arrive=display(leg.arriveAt);
  return join([depart ? 'المغادرة '+depart : 'وقت المغادرة غير محدد',
    arrive ? 'الوصول '+arrive : 'وقت الوصول غير محدد',leg.note]);
}
// Guard the links used by journeyRows before offering a draft or caching a saved model.
// A missing night can be intentional. A binding to a missing group cannot.
// Two stops, with an explicit return to the base before leaving for home.
// Only this shape may use a different city for the night of a visit.
function excursionDay(j) {
  if (j.stops.length!==2 || j.travelSegments?.length!==4) return null;
  const [base,away]=j.stops;
  if (!base?.id || !away?.id || !away.arrivalDate || !base.zone || base.zone!==away.zone) return null;
  const date=away.arrivalDate;
  if (date!==away.departureDate || !(base.arrivalDate<=date && date<base.departureDate)) return null;
  const day=j.referencePlan.days.find(d=>d?.date===date);
  if (!day || day.zone!==away.zone || day.city!==away.city) return null;
  if (!j.dayBindings.some(b=>b!=null && b.dayId===day.id && b.stopId===away.id)) return null;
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
function connectedRoute(j,trip) {
  const stops = j.stops.map(stop=>stop?.id);
  if (!stops.length || !stops.every(Boolean) || stops.includes('origin') || new Set(stops).size !== stops.length) return false;
  const route = ['origin',...stops];
  if (trip) route.push(trip.base.id);
  route.push('origin');
  return j.travelSegments.length === route.length-1 && j.travelSegments.every((segment,i)=>
    segment != null && segment.fromStopId === route[i] && segment.toStopId === route[i+1] &&
    segment.fromPlace?.name && segment.toPlace?.name && Array.isArray(segment.alternatives) &&
    segment.alternatives.every(option=>option?.mode));
}
function linkedGroup(group) {
  if (!group?.id || !Array.isArray(group.nights) || !Array.isArray(group.options)) return false;
  if (!group.options.every(option=>option?.id && option.name)) return false;
  return group.chosenOptionId === null || group.options.some(option=>option.id === group.chosenOptionId);
}
const {shortDate,fullDate}=require('./format.cjs');
function localTime(stamp,place) {
  if (!stamp || !place?.zone) return null;
  try {
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone:place.zone,year:'numeric',month:'2-digit',
      day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(stamp));
    const {year,month,day,hour,minute}=Object.fromEntries(parts.map(part=>[part.type,part.value]));
    return {date:year+'-'+month+'-'+day,clock:'⁦'+hour+':'+minute+'⁩'};
  } catch {return null;}
}
function endpoint(j,id) {
  return id==='origin'?j.origin:j.stops.find(stop=>stop.id===id);
}
function localLabel(value) {
  return value && shortDate(value.date)+' '+value.clock;
}
function validReturnTime(j,last) {
  const stop=endpoint(j,last.fromStopId);
  if (!stop || stop.departureDate>=j.endDate) return false;
  if (last.departAt!=null && localTime(last.departAt,stop)?.date!==stop.departureDate) return false;
  if (last.arriveAt!=null && localTime(last.arriveAt,j.origin)?.date!==j.endDate) return false;
  return last.departAt==null || last.arriveAt==null || Date.parse(last.departAt)<Date.parse(last.arriveAt);
}
// Only the last, locally dated arrival can bind to the origin.
function homeArrival(j,day,binding) {
  const days=j.referencePlan.days, last=j.travelSegments.at(-1);
  if (day!==days.at(-1) || day.date!==j.endDate || binding.lodgingGroupId!==null) return false;
  if (!j.origin?.city || !j.origin.zone || day.city!==j.origin.city || day.zone!==j.origin.zone) return false;
  return last?.role==='return' && last.toStopId==='origin' && validReturnTime(j,last);
}
const {hotelStops,pauseLabel,checkoutHotel}=require('./journey-stops.cjs');
function selectedTransfer(j,day) {
  return hotelStops(j,day)?.get(day.legs[0]?.id)?.hotel??null;
}
// Shared by draft and saved views. Keep ordinary and older day plans in visit order.
function daySequence(day,journey) {
  const stops=journey?.version===2?hotelStops(journey,day):null;
  if(stops?.size){
    const visits=new Map(day.visits.map(v=>[v.id,v]));
    const rows=[];
    let from;
    for(const leg of day.legs){
      const pair=stops.get(leg.id);
      const stop=pair?pauseLabel(pair,leg.arriveAt,localTime,day):null;
      rows.push({leg,from,to:pair?.hotel.name,stop});
      from=pair?.hotel.name;
      const visit=visits.get(leg.toId);
      if(visit)rows.push({visit});
    }
    return rows;
  }
  const byStart=new Map(day.legs.map(l=>[l.fromId,l]));
  const rows=[];
  function append(id){
    const leg=byStart.get(id);
    if(leg)rows.push({leg});
  }
  append(day.id+':start');
  for(const visit of day.visits){
    rows.push({visit});
    append(visit.id);
  }
  return rows;
}
function linkedOpening(j,day) {
  const first=day.legs.find(l=>l.fromId===day.id+':start');
  if (!first) return !day.legs.length && !day.visits.length;
  if (first.toId===(day.visits[0]?.id??day.id+':end')) return true;
  return Boolean(selectedTransfer(j,day));
}
function linkedDays(j,days,trip) {
  if (j.dayBindings.length !== days.length || !j.lodging.every(group=>linkedGroup(group))) return false;
  const bindings = new Map(j.dayBindings.map(b=>[b?.dayId,b]));
  if (bindings.size !== days.length) return false;
  return days.every(day=>{
    const binding = bindings.get(day.id);
    if (binding?.stopId === 'origin') return homeArrival(j,day,binding);
    if (!binding || !j.stops.some(stop=>stop.id === binding.stopId)) return false;
    const stopId=overnightBase(trip,day)?.id ?? binding.stopId;
    const nights=j.lodging.filter(g=>g.nights.includes(day.date));
    if (trip && nights.some(g=>g.stopId!==stopId)) return false;
    const group=nights.find(g=>g.stopId===stopId);
    const matches=group ? binding.lodgingGroupId===group.id :
      binding.lodgingGroupId===null || Boolean(checkoutHotel(j,day));
    return matches && hotelStops(j,day)!==null && (!trip || linkedOpening(j,day));
  });
}
function wholePlan(envelope) {
  const j = envelope?.journey;
  if (j?.version !== 2 || j.bookingExecuted !== false || envelope.referencePlan) return null;
  const p = j.referencePlan;
  if (p?.version !== 2 || p.strategy !== 'reference_model' || !Array.isArray(p.days) || !p.days.length) return null;
  if (![j.dayBindings,j.travelSegments,j.lodging,j.stops].every(value=>Array.isArray(value))) return null;
  const trip=excursionDay(j);
  return p.days.every(day=>displayableDay(day)) && connectedRoute(j,trip) && linkedDays(j,p.days,trip) ? p : null;
}

const modes = {flight:'طيران',rail:'قطار',car:'سيارة',transit:'نقل عام',taxi:'سيارة أجرة',ferry:'عبّارة',walk:'مشي',bike:'دراجة'};
const roles = {outbound:'الذهاب',intercity:'بين المدن',return:'العودة'};
const units = {person:'للشخص',party:'للمجموعة',vehicle:'للمركبة',room:'للغرفة'};
const join = parts => parts.filter(Boolean).join(' · ');
function observedTime(stamp) {
  if (typeof stamp!=='string' || !timestamp.test(stamp)) return null;
  const utc=localTime(stamp,{zone:'UTC'});
  return utc && fullDate(utc.date)+' '+utc.clock+' بالتوقيت العالمي';
}
function price(cost,evidence,period='') {
  if (!Number.isFinite(cost?.amount) || cost.amount < 0 || !units[cost.unit]) return null;
  const amount = `${cost.amount} ${cost.currency} ${units[cost.unit]}${period}`;
  if (evidence?.basis === 'model_estimate') return 'تقدير النموذج للميزانية · '+amount+' · لا يمثل عرض سعر';
  const observed=observedTime(cost.fetchedAt);
  if (!observed) return null;
  return `سعر مرصود · ${amount} · رُصد في ${observed}`;
}
function status(item) {
  if (item.bookingStatus === 'confirmed_from_evidence') return 'حجز موثّق';
  if (item.bookingStatus === 'traveler_reported') return 'بحسب المسافر';
  return 'مقترح';
}
function durationText(item) {
  if (item.durationMinutes == null) return 'المدة غير محددة';
  const length=item.durationMinutes+' دقيقة';
  return item.duration?.basis==='model_estimate' ? 'مدة تقديرية: '+length : length;
}
const mode = item => join([modes[item.mode] ?? 'انتقال',durationText(item),price(item.cost,item.costEvidence) ?? 'السعر غير محدد',item.note]);
function transport(segment,j,trip=null) {
  const route = 'من '+segment.fromPlace.name+' إلى '+segment.toPlace.name;
  const depart=localTime(segment.departAt,endpoint(j,segment.fromStopId));
  const arrive=localTime(segment.arriveAt,endpoint(j,segment.toStopId));
  const sameDay=depart?.date===arrive?.date;
  const arrivalLabel=arrive && (sameDay?arrive.clock:localLabel(arrive));
  const times=[
    depart ? 'المغادرة '+localLabel(depart) : 'وقت المغادرة غير محدد',
    arrivalLabel ? 'الوصول '+arrivalLabel : 'وقت الوصول غير محدد'
  ].join('\n');
  const estimate = (depart || arrive) && segment.timing?.basis === 'model_estimate';
  let title=roles[segment.role];
  if (trip && segment.role==='intercity') {
    title=segment.toStopId===trip.base.id ? 'العودة إلى '+trip.base.city : 'الذهاب إلى '+trip.day.city;
  }
  return {title:join([title,mode(segment),status(segment)]),
    lines:[[join([route,estimate && 'توقيت تقديري']),times].filter(Boolean).join('\n'),
      ...segment.alternatives.map(a=>'بديل · '+mode(a))]};
}
function lodgingLine(group,option) {
  const pick = group.selection === 'proposed' && group.chosenOptionId === option.id &&
    option.origin === 'model_suggestion' && option.bookingStatus === 'proposal_only';
  return join([option.name,option.area,option.address,pick ? 'ترشيح النموذج' : status(option),
    price(option.pricePerNight,option.priceEvidence,' لليلة الواحدة') ?? 'السعر غير محدد']);
}
// Use local calendar dates as supplied, never the browser's time zone.
function belongs(segment,day,j,binding) {
  const from=endpoint(j,segment.fromStopId);
  const date=localTime(segment.departAt,from)?.date ?? from?.departureDate;
  if (date && j.referencePlan.days.some(d=>d.date===date)) return date === day.date;
  if (segment.role === 'outbound') return day.date === j.startDate;
  if (segment.role === 'return') return day.date === j.endDate;
  return binding && j.dayBindings.find(b=>b.stopId===segment.toStopId)?.dayId === day.id;
}
function arrivalRow(j) {
  const segment=j.travelSegments.at(-1);
  const arrival=localTime(segment.arriveAt,j.origin);
  if (!arrival) return {title:'العودة إلى '+j.origin.city,lines:['وقت الوصول غير محدد']};
  const timing=segment.timing?.basis==='model_estimate'?'توقيت تقديري':null;
  return {title:'الوصول إلى '+j.origin.city,
    lines:[join([segment.toPlace.name,timing,arrival.clock,status(segment)])]};
}
function nightGroup(j,day,binding,trip=null) {
  const stopId=overnightBase(trip,day)?.id ?? binding?.stopId;
  return j.lodging.find(g=>binding && g.id===binding.lodgingGroupId && g.stopId===stopId && g.nights.includes(day.date));
}
function lodgingRow(j,day,binding,trip=null) {
  const group=nightGroup(j,day,binding,trip);
  const base=overnightBase(trip,day);
  const title=base ? 'المبيت بعد العودة إلى '+base.city : 'خيارات المبيت لهذه الليلة';
  return group ? {title,
    lines:group.options.length ? group.options.map(option=>lodgingLine(group,option)) : ['خيارات المبيت غير محددة بعد']} : null;
}
function journeyRows(j,dayId) {
  const day = j?.referencePlan.days.find(d=>d.id===dayId);
  if (!day) return [];
  const binding = j.dayBindings.find(b=>b.dayId===day.id);
  if (binding?.stopId==='origin' && homeArrival(j,day,binding)) return [arrivalRow(j)];
  const trip=excursionDay(j);
  const rows = j.travelSegments.filter(t=>trip && t.role==='intercity' ?
    day===trip.day : belongs(t,day,j,binding)).map(segment=>transport(segment,j,trip));
  const checkout=checkoutHotel(j,day);
  if(checkout){
    const stop=day.legs.some(l=>l.toId===checkout.id);
    const role=stop?'توقّف في يوم المغادرة':'نقطة الانطلاق في يوم المغادرة';
    rows.unshift({title:'مبيت الليلة السابقة · '+role,lines:[checkout.name]});
  }
  const stay=lodgingRow(j,day,binding,trip);
  if(stay)rows.push(stay);
  return rows;
}
// #598 has no origin/return city. Reuse formatting, not the V2 route
// validator or an invented origin. The boundary journey stays unresolved.
function datedJourneyRows(j,dayId) {
  const day=j?.referencePlan.days.find(d=>d.id===dayId);
  if(!day)return [];
  const binding=j.dayBindings.find(b=>b.dayId===day.id);
  const days=j.referencePlan.days;
  const rows=[];
  if(day===days[0])rows.push({title:'الذهاب غير محسوم',lines:['مدينة المغادرة ووسيلة الوصول لم تحددا بعد']});
  rows.push(...j.intercity.filter(t=>belongs(t,day,j,binding)).map(t=>transport(t,j)));
  const stay=lodgingRow(j,day,binding);
  if(stay)rows.push(stay);
  if(day===days.at(-1))rows.push({title:'العودة غير محسومة',lines:['مدينة العودة ووسيلة السفر لم تحددا بعد']});
  return rows;
}
// An uncertain acknowledgement must leave the pending request available for recovery.
function savedRevision(reply,draft) {
  const trip=reply?.trip;
  if (reply?.status!=='itinerary_saved' || reply.bookingExecuted!==false) return null;
  if (!trip?.id || trip.id!==draft?.trip?.id || !Number.isSafeInteger(trip.revision)) return null;
  return trip.revision===draft.trip.revision+1 ? trip.revision : null;
}
// Use day order, not city names or date arithmetic. An overnight leg need not have lodging.
function countReturnNight(rows,trip) {
  const stay=rows.find(row=>row.overnightCity);
  if (!stay) return;
  const base=rows.find(row=>row.stopId===trip.base.id);
  if (base) {
    base.nights++;
    base.returnNight=stay.start;
  }
}
function cityStops(j) {
  if(!j)return [];
  const rows=[],trip=excursionDay(j);
  for(const [index,day] of j.referencePlan.days.entries()){
    const binding=j.dayBindings.find(b=>b.dayId===day.id);
    const stop=j.stops.find(s=>s.id===binding?.stopId);
    if(!stop?.city)continue;
    const last=rows.at(-1);
    if(last?.stopId!==stop.id || last.end!==index){
      rows.push({stopId:stop.id,city:stop.city,dayId:day.id,start:index+1,nights:0});
    }
    const row=rows.at(-1);
    row.end=index+1;
    if(!nightGroup(j,day,binding,trip))continue;
    const base=overnightBase(trip,day);
    if(base)row.overnightCity=base.city;
    else row.nights++;
  }
  if (trip) countReturnNight(rows,trip);
  return rows;
}
module.exports = {completionNotice,legWindow,daySequence,selectedTransfer,cityStops,wholePlan,journeyRows,datedJourneyRows,savedRevision};
