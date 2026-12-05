// Activity card view model — spec §4.2, issue #71.
// Sources: the TripModel item (+ model.sources/bookings) and, when available,
// GET /trips/{tripId}/activities/{activityId}/offers (contract PartnerOffer).
const f=require('./format.cjs');
const {duration}=require('./day-model.cjs');

const AVAILABILITY={available:'متاح في هذا اليوم',unavailable:'غير متاح في هذا اليوم',unknown:'التوفر غير متحقق'};
const SOURCE_STATUS={verified:'متحقق',candidate:'مرشح يحتاج تحقق',stale:'قديم يحتاج إعادة تحقق'};
const host=url=>{try{return new URL(url).host.replace(/^www\./,'')}catch{return null}};
const when=iso=>{const d=String(iso??'').slice(0,10);return f.shortDate(d);};

function money(price){
 if(!price||!Number.isFinite(price.amount)||!price.currency||!price.fetchedAt)return null;
 const n=Number.isInteger(price.amount)?String(price.amount):price.amount.toFixed(2);
 return `${n} ${price.currency==='SAR'?'ر.س':price.currency} · حتى ${when(price.fetchedAt)}`;
}
function offerView(o){
 const rating=o.rating&&Number.isFinite(o.rating.value)&&o.rating.source&&o.rating.checkedAt?`${o.rating.value} من ${o.rating.scale} · ${o.rating.source}`:null;
 return {
  id:o.partnerId,name:o.partnerName,link:o.deepLink,affiliate:o.isAffiliate===true,
  availability:AVAILABILITY[o.availability]??AVAILABILITY.unknown,
  available:o.availability!=='unavailable',
  // Never show a price without its fetch time (contract + principle).
  price:money(o.price)??'السعر لدى الشريك',
  cancellation:o.cancellation&&o.cancellationCheckedAt?o.cancellation:null,
  rating,
 };
}

// A confirmed booking is not moved or removed from here; changes go through the booking flow.
// Pinned/protected items keep their time: the server refuses to move or remove them (#35).
function actionsFor(item,confirmed){
 if(item.completed||confirmed)return [];
 const pin={id:'pin',label:item.fixed?'إلغاء التثبيت':'تثبيت'},alt={id:'alternatives',label:'بدائل'};
 if(item.fixed||item.protected)return [alt,pin];
 return [{id:'move',label:'نقل'},alt,pin,{id:'remove',label:'حذف'}];
}

function activityView({model,dayId,itemId,offers}){
 const dayIndex=(model?.days??[]).findIndex(d=>d.id===dayId);
 const day=model?.days?.[dayIndex];
 const item=day?.items.find(i=>i.id===itemId);
 if(!item)return null;
 const booking=item.bookingId?(model.bookings??[]).find(b=>b.id===item.bookingId):null;
 const confirmed=item.kind==='booking'&&item.status==='imported_confirmation';
 const sources=(model.sources??[]).filter(s=>s.activityId===item.activityId||(item.sourceIds??[]).includes(s.id))
  .map(s=>({id:s.id,label:host(s.url)??'مصدر',url:s.url,status:SOURCE_STATUS[s.status]??'غير مصنّف',at:when(s.retrievedAt)}));
 const offerList=(offers?.offers??[]).map(offerView);
 return {
  title:item.title,place:item.place!==item.title?item.place:null,
  facts:[
   {label:'في برنامجك',value:`اليوم ${dayIndex+1} · ${f.dayDate(day.date)}`},
   {label:'الوقت',value:`${f.clock(item.start)} – ${f.clock(Math.min(1440,item.start+item.duration))}`},
   {label:'المدة المقترحة',value:duration(item.duration)},
   {label:'نافذة مرنة',value:item.earliest!=null&&item.latest!=null?`${f.clock(item.earliest)} – ${f.clock(item.latest)}`:'غير محددة'},
  ],
  flags:[item.fixed||item.protected?'مثبّت':null,item.completed?'تم':null].filter(Boolean),
  booking:confirmed
   ?{state:'confirmed',title:'محجوز ومؤكد',detail:[booking?.provider?`لدى ${booking.provider}`:null,booking?.reference?`المرجع ${booking.reference}`:null].filter(Boolean).join(' · ')}
   :offerList.length?{state:'offers',title:'احجز من الشريك',note:'الترتيب حسب التوفر والإلغاء والسعر والتقييم، لا حسب العمولة.',offers:offerList}
   :{state:'none',title:'لا خيارات حجز مرتبطة بعد',note:'إن كان يحتاج حجزًا فاحجزه من مصدره، ثم أرسل التأكيد ليُربط هنا.'},
  sources,
  sourcesNote:sources.length?null:'لا مصادر مرتبطة بهذا العنصر؛ أُضيف يدويًا.',
  actions:actionsFor(item,confirmed),
 };
}
module.exports={activityView,offerView};
