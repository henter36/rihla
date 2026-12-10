// Activity card view model — spec §4.2, issue #71.
// Sources: the TripModel item (+ model.sources/bookings) and, when available,
// GET /trips/{tripId}/activities/{activityId}/offers (contract PartnerOffer).
const f=require('./format.cjs');
const fm=require('./fixed-model.cjs');
const {duration,visitLength}=require('./day-model.cjs');

const AVAILABILITY={available:'متاح في هذا اليوم',unavailable:'غير متاح في هذا اليوم',unknown:'التوفر غير متحقق'};
// source_observation_unconfirmed: what the server sends for a value read from the source page and
// not yet confirmed (trip-model projection). Without it every generated activity read «غير مصنّف».
const SOURCE_STATUS={verified:'متحقق',candidate:'مرشح يحتاج تحقق',stale:'قديم يحتاج إعادة تحقق',source_observation_unconfirmed:'مقروء من المصدر، غير مؤكد'};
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
// Only actions that work in this version are listed («بدائل» and «تثبيت» return when implemented).
function actionsFor(item,confirmed){
 if(item.completed||confirmed||item.fixed||item.protected)return [];
 return [{id:'move',label:'نقل'},{id:'remove',label:'حذف'}];
}

function bookingCard(booking,confirmed,offerList){
 if(fm.isManual(booking))return {state:'confirmed',title:'موعد ثابت أدخلته',detail:'لا يحرّكه رِحلة، ولم يُحجز عن طريقنا.'};// #309
 if(confirmed)return {state:'confirmed',title:'محجوز ومؤكد',detail:[booking?.provider?`لدى ${booking.provider}`:null,booking?.reference?`المرجع ${booking.reference}`:null].filter(Boolean).join(' · ')};
 if(offerList.length)return {state:'offers',title:'احجز من الشريك',note:'الترتيب حسب التوفر والإلغاء والسعر والتقييم، لا حسب العمولة.',offers:offerList};
 return {state:'none',title:'لا خيارات حجز مرتبطة بعد',note:'إن كان يحتاج حجزًا فاحجزه من مصدره، ثم أرسل التأكيد ليُربط هنا.'};
}
function activityView({model,dayId,itemId,offers}){
 const dayIndex=(model?.days??[]).findIndex(d=>d.id===dayId);
 const day=model?.days?.[dayIndex];
 const item=day?.items.find(i=>i.id===itemId);
 if(!item)return null;
 const booking=item.bookingId?(model.bookings??[]).find(b=>b.id===item.bookingId):null;
 const confirmed=item.kind==='booking'&&item.status==='imported_confirmation';
 const sources=itemSources(item,model.sources);
 const offerList=(offers?.offers??[]).map(offerView);
 return {
  title:item.title,place:item.place!==item.title?item.place:null,
  address:item.address??null,
  maps:mapsLink(item),
  summary:item.summary?.text??null,
  summaryNote:item.summary?.text?null:'لا نبذة متحقق منها بعد عن هذا النشاط.',
  summarySource:excerptSource(item.summary,model.sources),
  facts:[
   {label:'في برنامجك',value:`اليوم ${dayIndex+1} · ${f.dayDate(day.date)}`},
   {label:'الوقت',value:`${f.clock(item.start)} – ${f.clock(Math.min(1440,item.start+item.duration))}`},
   {label:'المدة المقترحة',value:visitLength(item)},
   {label:'نافذة مرنة',value:item.earliest!=null&&item.latest!=null?`${f.clock(item.earliest)} – ${f.clock(item.latest)}`:'غير محددة'},
  ],
  flags:[item.fixed||item.protected?'مثبّت':null,item.completed?'تم':null].filter(Boolean),
  booking:bookingCard(booking,confirmed,offerList),
  sources,
  sourcesNote:sourcesNote(item,sources),
  actions:actionsFor(item,confirmed),
 };
}
// Google Maps URLs (official, no key): by confirmed place ID when we have one (#127),
// otherwise an explicitly labelled name search — never presented as a confirmed location.
function mapsLink(item){
 const q=encodeURIComponent(item.place??item.title);
 if(item.placeId)return {label:'افتح في الخرائط',url:`https://www.google.com/maps/search/?api=1&query=${q}&query_place_id=${encodeURIComponent(item.placeId)}`,note:null};
 return {label:'ابحث عنه في الخرائط',url:`https://www.google.com/maps/search/?api=1&query=${q}`,note:'بحث بالاسم؛ تأكد أنه المكان الصحيح قبل الذهاب.'};
}

// #157/#165: the summary is a short excerpt in the publisher's language, not text the app wrote.
function excerptSource(summary,all){
 if(!summary?.text||!summary.sourceId)return null;// no source id: nothing to attribute (preview samples)
 const src=(all??[]).find(s=>s.id===summary.sourceId);
 const site=src?host(src.url):null;
 return site?`مقتطف من ${site}${src.retrievedAt?` · ${when(src.retrievedAt)}`:''}، بلغة المصدر.`:'مقتطف من مصدر الفعالية، بلغة المصدر.';
}

// Sources linked to one item: by activity or by the item's own source IDs.
function itemSources(item,all){
 return (all??[]).filter(s=>s.activityId===item.activityId||(item.sourceIds??[]).includes(s.id))
  .map(s=>({id:s.id,label:host(s.url)??'مصدر',url:s.url,status:SOURCE_STATUS[s.status]??'غير مصنّف',at:when(s.retrievedAt)}));
}
// #485: one line for lists (the draft before saving) — which sites, and how far they are checked.
// Several sources with different states are not summarised as the best of them.
function sourceLine(item,all){
 const sources=itemSources(item,all);
 if(!sources.length)return sourcesNote(item,sources);
 const sites=[...new Set(sources.map(x=>x.label))];
 const states=[...new Set(sources.map(x=>x.status))];
 return `المصدر: ${sites.join('، ')} · ${states.length===1?states[0]:'حالات تحقق مختلفة'}`;
}

function sourcesNote(item,sources){
 if(sources.length)return null;
 return item.provenance==='user_added'?'أضفته بنفسك؛ لا يوجد مصدر مرتبط.':'لا يوجد مصدر مرتبط بهذا العنصر.';
}

module.exports={activityView,offerView,mapsLink,itemSources,sourceLine};
