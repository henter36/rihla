// Daily program view model from GET /trips/{tripId}/model (TripModel, contract 0.2+).
// Read-only. Nothing is shown as confirmed unless the server marks it so.
const f=require('./format.cjs');
const fm=require('./fixed-model.cjs');

const MODE={walk:'مشي',car:'سيارة',transit:'نقل عام',taxi:'أجرة'};
const TRANSITION_STATUS={
 route_review_required:'لم يُتحقق من الانتقال بعد',
 same_label_identity_unchecked:'المكان نفسه؟ يحتاج تأكيدًا',
 historical_transition_not_rechecked:'انتقال سابق لم يُعد فحصه',
};
const duration=m=>{
 if(!Number.isInteger(m)||m<=0)return null;
 const h=Math.floor(m/60),r=m%60;
 const hours=h?f.arabicCount(h,{one:'ساعة',two:'ساعتان',few:k=>`${k} ساعات`,many:k=>`${k} ساعة`}):'';
 if(!r)return hours;
 return hours?`${hours} و${f.minutes(r)}`:f.minutes(r);
};
// #485 (contract proposal #520): a duration the model estimated is said to be an estimate wherever
// a visit's length is shown. Published, traveler-set or unclassified durations read as before.
const ESTIMATED=' · مدة تقديرية';
const visitLength=item=>{
 const text=duration(item?.duration);
 return text&&item.kind==='activity'&&item.durationBasis==='model_estimate'?text+ESTIMATED:text;
};
const range=(start,dur)=>{
 const a=f.clock(start),b=f.clock(Math.min(1440,start+dur));
 return a&&b?`${a} – ${b}`:null;
};

const BADGE={bookable:{label:'احجز من الشريك',tone:'warn',detail:null},not_required:{label:'لا يحتاج حجزًا',tone:'neutral',detail:null}};
// A fixed appointment the traveler entered (#309) is «موعدك», never «مؤكد لدى manual».
function bookingBadge(state,booking){
 if(fm.isManual(booking))return {label:'موعدك',tone:'neutral',detail:null};
 if(state==='confirmed')return {label:'مؤكد',tone:'success',detail:booking?.provider?`لدى ${booking.provider}`:null};
 return BADGE[state]??null;
}
function visitItem(item,bookingsById){
 const confirmed=item.kind==='booking'&&item.status==='imported_confirmation';
 const flags=[];
 if(item.completed)flags.push('تم');
 if(item.fixed||item.protected)flags.push('مثبّت');
 // contract C4 (#63) adds item.bookingState; until then only imported confirmations are "confirmed".
 const state=item.bookingState??(confirmed?'confirmed':null);
 const booking=item.bookingId?bookingsById.get(item.bookingId):null;
 return {
  type:'visit',id:item.id,activityId:item.activityId,title:item.title,place:item.place,
  time:range(item.start,item.duration),length:visitLength(item),
  booking:bookingBadge(state,booking),
  flags,
  sources:item.sourceIds?.length??0,
 };
}
function legWindow(from,to){
 if(from==null||to==null)return null;
 if(from>=to)return `الانطلاق ${f.clock(from)}`;
 return `بين ${f.clock(from)} و${f.clock(to)}`;
}
function legItem(item){
 // Same label at both ends (e.g. the hotel then a check-in at the hotel): not a trip to review.
 // Shown as a quiet note; it is settled when the stops are confirmed in the route review.
 if(item.status==='same_label_identity_unchecked'||(item.from&&item.from===item.to)){
  return {type:'note',id:item.id,text:`لا انتقال: في «${item.from}» نفسه`,time:null};
 }
 return {
  type:'leg',id:item.id,mode:MODE[item.mode]??'وسيلة غير محددة',
  from:item.from,to:item.to,
  window:legWindow(item.earliestDeparture,item.arrivalDeadline),
  minutes:Number.isInteger(item.minutes)?item.minutes:null,
  status:item.verified?null:(TRANSITION_STATUS[item.status]??'غير متحقق'),
 };
}
function noteItem(item){return {type:'note',id:item.id,text:item.text,time:f.clock(item.minute)};}

function chooseDay(days,today,requested){
 if(requested&&days.some(d=>d.id===requested))return requested;
 return days.find(d=>d.date===today)?.id??days.find(d=>d.date>today)?.id??days[0]?.id??null;
}

function dayProgramView({model,dayId,today}){
 const days=model?.days??[];
 if(!days.length)return {empty:true,chips:[],items:[],title:'لا أيام في هذه الرحلة'};
 const selected=chooseDay(days,today,dayId);
 const index=days.findIndex(d=>d.id===selected);
 const day=days[index];
 const bookingsById=new Map((model.bookings??[]).map(b=>[b.id,b]));
 const items=day.items.map(i=>i.kind==='transition'?legItem(i):i.kind==='note'?noteItem(i):visitItem(i,bookingsById));
 const visits=items.filter(i=>i.type==='visit');
 const legs=items.filter(i=>i.type==='leg');
 const unverifiedLegs=legs.filter(l=>l.status).length;
 const confirmed=visits.filter(v=>v.booking?.label==='مؤكد').length;
 const visitsText=f.arabicCount(visits.length,{zero:'لا أنشطة',one:'نشاط واحد',two:'نشاطان',few:k=>`${k} أنشطة`,many:k=>`${k} نشاطًا`});
 return {
  empty:false,dayId:selected,
  title:`اليوم ${index+1}`,subtitle:f.dayDate(day.date),
  chips:days.map((d,i)=>({id:d.id,label:`اليوم ${i+1}`,sub:f.shortDate(d.date),selected:d.id===selected,isToday:d.date===today})),
  summary:[visitsText,confirmed?`${confirmed} مؤكد`:null,`${MODE[day.mode]??day.mode} · ${f.clock(day.start)} – ${f.clock(day.end)}`].filter(Boolean).join(' · '),
  // contract C4 (#63) adds day.feasibility; hidden until measured.
  feasibility:Number.isInteger(day.feasibility?.score)?{score:day.feasibility.score,reasons:(day.feasibility.reasons??[]).map(r=>r.text)}:null,
  warning:unverifiedLegs?`${f.arabicCount(unverifiedLegs,{one:'انتقال واحد',two:'انتقالان',few:k=>`${k} انتقالات`,many:k=>`${k} انتقالًا`})} بلا تحقق من المسار — المدد غير محسوبة بعد`:null,
  startPlace:day.startPlace,endPlace:day.endPlace,
  items,
 };
}
module.exports={dayProgramView,chooseDay,duration,visitLength};
