// ReferenceWholeJourneyV2Proposed is separate from a bare version-2 day plan.
// V2 and the isolated V4 rehearsal can carry explicit null clocks.
// A missing field is not a declared unknown. No times are derived from day bounds.
const timestamp=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const generalJourney=j=>j?.version==='synthetic-rehearsal'||j?.version==='general-v4';
function validClock(value) {
  return value===null || (typeof value==='string' && timestamp.test(value) && Number.isFinite(Date.parse(value)));
}
function validDailyMode(mode,general){
  return (general && mode===null) || (typeof mode==='string' && mode.trim().length>0);
}
function displayableLeg(leg,day,general) {
  if(!leg || !validDailyMode(leg.mode,general))return false;
  if(!validClock(leg.departAt) || !validClock(leg.arriveAt))return false;
  if(leg.departAt && leg.arriveAt && Date.parse(leg.arriveAt)<Date.parse(leg.departAt))return false;
  if(leg.durationMinutes!==null)return Number.isSafeInteger(leg.durationMinutes) && leg.durationMinutes>=0;
  if(leg.duration?.basis!=='unknown' || !leg.fromId || !leg.toId || leg.fromId===leg.toId)return false;
  if(day.legs.length===1 && !day.visits.length)return leg.fromId===day.id+':start' && leg.toId===day.id+':end';
  return true;
}
function displayableDay(day,general=false) {
  return Array.isArray(day?.legs) && Array.isArray(day.visits) && day.legs.every(leg=>displayableLeg(leg,day,general));
}
const planCoverage=require('./plan-coverage.cjs');
function completionNotice(j) {
  if(generalJourney(j)){
    const {missing}=planCoverage(j);
    if(!missing.length)return null;
    return 'البرنامج غير مكتمل. لم يرد جدول ليوم '+missing.map(date=>fullDate(date)).join('، ')+'.';
  }
  if(j?.version===2 && j.referencePlan.days.some(d=>d.legs.some(l=>l.durationMinutes===null))){
    return 'خطة تحتاج استكمالًا. مدة بعض التنقلات غير محددة. تحقّق من المدة والأوقات قبل الاعتماد على الجدول.';
  }
  const pending=l=>l.departAt===null || l.arriveAt===null;
  if (j?.version!==2 || !(j.travelSegments.some(leg=>pending(leg)) || j.referencePlan.days.some(d=>d.legs.some(leg=>pending(leg))))) return null;
  return 'خطة تحتاج استكمالًا. بعض أوقات التنقل غير محددة. تحقّق منها قبل الاعتماد على الجدول.';
}
function legDay(day,journey){
  return journey?.version===2||generalJourney(journey)?day:null;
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
const {localTime,excursionDay,overnightBase,excursionWindow}=require('./excursion-route.cjs');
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
  const trip=journey?.version===2?excursionDay(journey):null;
  if(trip?.day!==day)return localRows(day,journey);
  const window=excursionWindow(journey,day);
  if(!window)return [];
  const main=segment=>{
    const {title,lines}=transport(segment,journey,trip);
    return {main:{id:'main:'+segment.id,mode:title,window:lines.join('\n')}};
  };
  if(window.rows)return window.rows.map(row=>row.segment?main(row.segment):row);
  return [main(journey.travelSegments[1]),...localRows(day,journey),main(journey.travelSegments[2])];
}
function excursionLabel(day,journey){
  if(journey?.version!==2 || excursionDay(journey)?.day!==day)return null;
  return excursionWindow(journey,day)?.label;
}
function orderedRows(day){
 // A hotel or intercity endpoint need not be a visit. Keep every leg in
 // response order, including repeated origins. Never synthesize missing legs.
 const positions=new Map(day.visits.map((visit,i)=>[visit.id,i]));
 const rows=[];
 let next=0;
 function through(index){
  while(next<=index)rows.push({visit:day.visits[next++]});
 }
 for(const leg of day.legs){
  through(positions.get(leg.fromId)??-1);
  rows.push({leg});
  through(positions.get(leg.toId)??-1);
 }
 through(day.visits.length-1);
 return rows;
}
function localRows(day,journey) {
  if(generalJourney(journey))return orderedRows(day);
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
    if(!matches || hotelStops(j,day)===null)return false;
    if(trip?.day!==day)return !trip || linkedOpening(j,day);
    const window=excursionWindow(j,day);
    return Boolean(window && (window.rows || linkedOpening(j,day)));
  });
}
const {rehearsalRoute}=require('./rehearsal-route.cjs');
function boundGeneralDay(j,day){
  const binding=j.dayBindings.find(b=>b?.dayId===day.id);
  if(binding?.stopId!=='return_city')return j.stops.some(stop=>stop.id===binding?.stopId);
  return day===j.referencePlan.days.at(-1)&&binding.lodgingGroupId===null&&
    day.city===j.returnCity?.city&&day.zone===j.returnCity?.zone;
}
function syntheticPlan(j){
  const p=j.referencePlan;
  if(j.bookingExecuted!==false||j.estimatedTotalCost!==null||p?.strategy!=='reference_model'||p.readiness!=='conditional')return null;
  if(!Array.isArray(p.days)||!p.days.length||!p.days.every(day=>displayableDay(day,true)))return null;
  if(!Array.isArray(j.stops)||!j.stops.length||!j.stops.every(stop=>stop?.id&&stop.city))return null;
  if(!rehearsalRoute(j))return null;
  if(!Array.isArray(j.lodging)||!j.lodging.every(g=>linkedGroup(g))||!Array.isArray(j.pendingTravelDates))return null;
  return p.days.every(d=>boundGeneralDay(j,d))?p:null;
}
function wholePlan(envelope) {
  const j = envelope?.journey;
  const build=process.env.EXPO_PUBLIC_RIHLA_APP_MODE;
  if(build==='traveler-general'&&generalJourney(j)&&!envelope.referencePlan)return syntheticPlan(j);
  if(build==='traveler-general-rehearsal'&&j?.version==='synthetic-rehearsal'&&!envelope.referencePlan)return syntheticPlan(j);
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
function claimedPrice(value,period=''){
  if(!Number.isFinite(value?.amount)||value.amount<0||!value.currency)return null;
  const unit=units[value.unit]??'وحدة التسعير غير محددة';
  return 'سعر غير مؤكّد · '+value.amount+' '+value.currency+' '+unit+period;
}
function lodgingLine(group,option,general=false) {
  const pick = group.selection === 'proposed' && group.chosenOptionId === option.id &&
    option.origin === 'model_suggestion' && option.bookingStatus === 'proposal_only';
  return join([option.name,option.area,option.address,pick ? 'ترشيح النموذج' : status(option),
    price(option.pricePerNight,option.priceEvidence,' لليلة الواحدة') ?? (general?claimedPrice(option.pricePerNight,' لليلة الواحدة'):null) ?? 'السعر غير محدد']);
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
    lines:group.options.length ? group.options.map(option=>lodgingLine(group,option,generalJourney(j))) : ['خيارات المبيت غير محددة بعد']} : null;
}
function localStampLabel(stamp){
  if(!stamp)return 'غير محدد';
  const offset=stamp.match(/([+-]\d{2}:\d{2})$/)?.[1]??'';
  return stamp.slice(0,10)+' · '+stamp.slice(11,16)+' (UTC'+offset+')';
}
function generalMode(segment){
  return join([modes[segment.mode]??'وسيلة السفر غير محددة',durationText(segment),
    price(segment.cost,segment.costEvidence)??claimedPrice(segment.cost)??'السعر غير محدد',segment.note]);
}
function sampleTransfer(title,segment,place,window){
  const lines=[place,segment?.fromPlace?.name,segment?.fromPlace?.address,segment?.toPlace?.name,segment?.toPlace?.address,
    'المغادرة '+localStampLabel(segment?.departAt),'الوصول '+localStampLabel(segment?.arriveAt),
    segment?generalMode(segment):'وسيلة السفر غير محددة'];
  if(window)lines.push('التوقيت الذي أدخلته '+localStampLabel(window.earliest)+
    (window.latest!==window.earliest?' — '+localStampLabel(window.latest):''));
  for(const alternative of segment?.alternatives??[])lines.push('بديل · '+generalMode(alternative));
  return {title,lines:lines.filter(Boolean),segment};
}
function missingDateRows(j){
  return planCoverage(j).missing.map(date=>{
    const groups=j.lodging.filter(g=>g.nights.includes(date));
    const lines=groups.flatMap(g=>g.options.map(o=>lodgingLine(g,o,true)));
    const label=j.pendingTravelDates.includes(date)?'يوم سفر بلا جدول محلي':'لم يرد جدول لهذا اليوم';
    return {groups,title:fullDate(date)+' · '+label,lines:lines.length?['خيارات المبيت لهذه الليلة',...lines]:['المبيت غير محسوم']};
  });
}
function intercityRow(arrival,stop){
  const row=sampleTransfer('من '+arrival.base.city+' إلى '+stop.city,arrival.out);
  // Stay dates are not a departure or arrival time for the segment.
  if(!arrival.out.departAt&&!arrival.out.arriveAt&&stop.arrivalDate){
    row.lines.unshift('تاريخ الوصول إلى المحطة بحسب الإقامة · '+fullDate(stop.arrivalDate));
  }
  return row;
}
function simulationRows(j,day,binding){
  const rows=[{title:j.version==='general-v4'?'خطة تحتاج استكمالًا':'برنامج اصطناعي يحتاج استكمالًا',lines:[fullDate(day.date)+' · '+day.zone]}];
  if(day===j.referencePlan.days[0]){
    rows.push(sampleTransfer('الذهاب',j.outbound.segment,j.origin?.city||'مدينة الانطلاق غير محددة',j.windows.arrival));
    rows.push(...missingDateRows(j));
  }
  const route=rehearsalRoute(j);
  const trip=route.excursions.get(day.id);
  const arrival=route.arrivals.get(binding.stopId);
  if(arrival&&j.dayBindings.find(item=>item.stopId===binding.stopId)?.dayId===day.id){
    rows.push(intercityRow(arrival,j.stops.find(s=>s.id===binding.stopId)));
  }
  if(trip)rows.push(sampleTransfer('من '+trip.away.city+' إلى '+trip.base.city,trip.back));
  const stay=lodgingRow(j,day,binding,trip);
  if(stay)rows.push({...stay,groups:[nightGroup(j,day,binding,trip)]});
  else if(day.date<j.endDate)rows.push({title:'المبيت',lines:['غير محسوم لهذه الليلة']});
  if(day===j.referencePlan.days.at(-1)||day.date===j.return.segment?.departAt?.slice(0,10))rows.push(sampleTransfer('العودة',j.return.segment,
    j.returnCity?.city||'مدينة العودة غير محددة',j.windows.departure));
  return rows;
}
function journeyRows(j,dayId,{timeline=false,cards=false}={}) {
  const day = j?.referencePlan.days.find(d=>d.id===dayId);
  if (!day) return [];
  const binding = j.dayBindings.find(b=>b.dayId===day.id);
  if(generalJourney(j)){
    const rows=simulationRows(j,day,binding);
    return cards?rows:rows.map(({title,lines})=>({title,lines}));
  }
  if (binding?.stopId==='origin' && homeArrival(j,day,binding)) return [arrivalRow(j)];
  const trip=excursionDay(j);
  const rows = j.travelSegments.filter(t=>trip && t.role==='intercity' ?
    !timeline && day===trip.day : belongs(t,day,j,binding)).map(segment=>transport(segment,j,trip));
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
  const stay=rows.find(row=>row.overnightCity&&row.dayId===trip.day.id);
  if (!stay) return;
  const base=rows.find(row=>row.stopId===trip.base.id);
  if (base) {
    base.nights++;
    base.returnNight=stay.start;
  }
}
function cityStops(j) {
  if(!j)return [];
  const rows=[],legacy=excursionDay(j);
  const route=generalJourney(j)?rehearsalRoute(j):null;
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
    const trip=route?.excursions.get(day.id)??legacy;
    if(!nightGroup(j,day,binding,trip))continue;
    const base=overnightBase(trip,day);
    if(base)row.overnightCity=base.city;
    else row.nights++;
  }
  if(route){
    for(const date of planCoverage(j).missing){
      for(const group of j.lodging.filter(g=>g.nights.includes(date))){
        const row=rows.find(r=>r.stopId===group.stopId);
        if(row)row.nights++;
      }
    }
  }
  if(legacy)countReturnNight(rows,legacy);
  for(const trip of route?.excursions.values()??[])countReturnNight(rows,trip);
  return rows;
}
module.exports = {generalJourney,excursionLabel,completionNotice,legDay,legWindow,daySequence,selectedTransfer,cityStops,wholePlan,journeyRows,datedJourneyRows,savedRevision};
