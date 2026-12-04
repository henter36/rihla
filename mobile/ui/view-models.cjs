// Pure mapping from contract payloads (contracts/openapi.yaml) to screen models.
// Screens render these models only; they never format raw payload fields themselves.
const f=require('./format.cjs');
const nav=require('./nav-policy.cjs');

const STAGES=[['plan','خطّط'],['book','احجز'],['link','اربط'],['manage','أدر']];
const complete=s=>s&&s.total>0?s.done>=s.total:true;
const pct=s=>s&&s.total>0?Math.max(0,Math.min(1,s.done/s.total)):0;

function pendingConfirmations(n){
 if(n<=0)return 'كل التأكيدات مربوطة';
 if(n===1)return 'تأكيد بالانتظار';if(n===2)return 'تأكيدان بالانتظار';
 return n<=10?`${n} تأكيدات بالانتظار`:`${n} تأكيدًا بالانتظار`;
}
function stageCaption(id,s,trip,today){
 switch(id){
  case 'plan':return complete(s)?'البرنامج جاهز':'قيد الإعداد';
  case 'book':return s.total?`${s.done} من ${s.total} محجوزة`:'لا حجوزات مطلوبة';
  case 'link':return pendingConfirmations(s.total-s.done);
  case 'manage':
   if(trip.phase==='during')return `اليوم ${Math.min(s.total,(f.daysBetween(trip.startDate,today)??0)+1)} من ${s.total}`;
   if(trip.phase==='after')return 'انتهت';
   return trip.startDate?`يبدأ ${f.shortDate(trip.startDate)}`:'بعد تحديد التواريخ';
 }
}
function stagesView(trip,today){
 let currentFound=false;
 return STAGES.map(([id,label])=>{
  const s=trip.stages?.[id]??{done:0,total:0};
  const done=id==='manage'?trip.phase==='after':complete(s);
  const state=done?'done':currentFound?'todo':(currentFound=true,'current');
  return {id,label,state,progress:id==='manage'?(trip.phase==='after'?1:trip.phase==='during'?pct(s):0):done?1:pct(s),caption:stageCaption(id,s,trip,today)};
 });
}

const ACTION_CTA={link_confirmation:'راجع واربط',book_activity:'احجز',fill_gap:'اقترح'};
const ACTION_TONE={link_confirmation:'primary',book_activity:'warn',fill_gap:'neutral'};
function actionsView(actions){
 const items=Array.isArray(actions?.items)?[...actions.items]:[];
 items.sort((a,b)=>a.priority-b.priority);
 return items.filter(a=>ACTION_CTA[a.kind]).map(a=>({
  id:a.id,kind:a.kind,title:a.title,
  // Urgency is shown only when it came from a partner (contract: urgency.source).
  detail:a.urgency?.reason&&a.urgency?.source?`${a.urgency.reason} · حسب الشريك`:(a.detail??null),
  cta:ACTION_CTA[a.kind],tone:ACTION_TONE[a.kind],target:a.target??{},
 }));
}

function otherTripView(t){
 if(t.phase==='planning')return {id:t.id,title:t.destination,subtitle:t.startDate?`مسودة · ${f.dateRange(t.startDate,t.endDate)}`:'مسودة · التواريخ غير محددة',tag:'مسودة',cta:null};
 if(t.phase==='after')return {id:t.id,title:t.destination,subtitle:['انتهت',f.monthYear(t.startDate),f.tripLength(t.startDate,t.endDate)].filter(Boolean).join(' · '),tag:null,cta:'استخدمها قالبًا'};
 return {id:t.id,title:t.destination,subtitle:f.dateRange(t.startDate,t.endDate)??'',tag:null,cta:null};
}

function tripsView({trips,actions,today}){
 const list=trips?.trips??[];
 const focus=nav.focusTrip(list);
 const actionItems=focus?actionsView(actions):[];
 const warnings=[];
 if(focus&&Number.isInteger(focus.actionCount)&&focus.actionCount!==actionItems.length)
  warnings.push(`عدد الإجراءات في الملخص (${focus.actionCount}) لا يطابق القائمة (${actionItems.length})`);
 const remainingBookings=focus?Math.max(0,(focus.stages?.book?.total??0)-(focus.stages?.book?.done??0)):0;
 return {
  empty:!focus,
  phase:nav.phaseOf(focus),
  badge:nav.badgeLabel(focus&&focus.phase!=='after'?actionItems.length:0),
  focus:focus&&{
   id:focus.id,title:focus.destination,
   countdown:focus.phase==='before'?f.inDays(f.daysBetween(today,focus.startDate)):focus.phase==='during'?'الرحلة جارية':null,
   meta:[f.dateRange(focus.startDate,focus.endDate),f.tripLength(focus.startDate,focus.endDate),f.travelers(focus.travelers)].filter(Boolean).join(' · '),
   image:focus.image??null,
   stages:stagesView(focus,today),
   primaryCta:'افتح البرنامج',
   secondaryCta:remainingBookings>0&&focus.phase!=='after'?`أكمل الحجز (${remainingBookings})`:null,
  },
  actions:actionItems,
  others:list.filter(t=>t!==focus).map(otherTripView),
  startOptions:[
   {id:'describe',title:'صف رحلتك',hint:'نصًا أو صوتًا'},
   {id:'import',title:'من حجز موجود',hint:'حوّل التأكيد لبريدك الخاص'},
   {id:'compare',title:'ساعدني أختار',hint:'قارن الوجهات'},
  ],
  warnings,
 };
}

const CHECK_GROUPS=[['this_week','هذا الأسبوع'],['three_days_before','قبل السفر بـ 3 أيام'],['travel_day','يوم السفر']];
function nowView({now,trip}){
 if(!now||now.phase==='none'||now.phase==='planning')return {mode:'idle',title:'لا رحلة قريبة',hint:'ابدأ رحلة من «رحلاتي» وستظهر هنا قائمة التجهيز.'};
 if(now.phase==='before'){
  const b=now.before??{};
  const n=Number.isInteger(b.daysUntil)?b.daysUntil:null;
  return {
   mode:'before',destination:trip?.destination??'',
   countdownNumber:n,countdownUnit:n===null?'':n===1?'يوم':n===2?'يومان':n<=10?'أيام':'يومًا',
   departure:b.departure?.source==='linked_confirmation'?`الإقلاع ${f.dayDate(b.departure.date)} · ${f.clock(b.departure.minute)}`:(trip?.startDate?`السفر ${f.dayDate(trip.startDate)} · الوقت بعد ربط تأكيد الطيران`:null),
   liveFrom:trip?.startDate?`تتحول هذه الشاشة إلى مرافق حي صباح ${f.shortDate(trip.startDate)}`:null,
   groups:CHECK_GROUPS.map(([id,label])=>({id,label,items:(b.checklist??[]).filter(c=>c.group===id).map(c=>({id:c.id,title:c.title,done:!!c.done,target:c.target??null}))})).filter(g=>g.items.length),
  };
 }
 if(now.phase==='during'){
  const d=now.during??{};
  return {mode:'during',current:d.current?.title??null,next:d.next?.title??null,nextAt:f.clock(d.next?.startMinute),leaveAt:f.clock(d.leaveAtMinute),suggestion:d.suggestion?.text??null,offline:!!d.offline};
 }
 return {mode:'after',title:'انتهت الرحلة',hint:'يمكنك استخدامها قالبًا لرحلة جديدة من «رحلاتي».'};
}

const PACE={relaxed:'هادئ · 3–4 أنشطة يوميًا',moderate:'متوسط · 4–5 أنشطة',intense:'مكثف · 6 أنشطة فأكثر'};
const SPEND={budget:'اقتصادي',moderate:'متوسط',premium:'مرتفع'};
const INTEREST={history:'تاريخ',nature:'طبيعة',markets:'أسواق',food:'طعام',art:'فن',family:'عائلي',shopping:'تسوق'};
const senders=n=>n===1?'عنوان واحد':n===2?'عنوانان':n>=3&&n<=10?`${n} عناوين`:`${n} عنوانًا`;
function accountView({preferences,inbox}){
 const p=preferences??{};
 const tr=p.travelers??{};
 const people=[tr.adults?(tr.adults===1?'بالغ':tr.adults===2?'بالغان':`${tr.adults} بالغين`):null,tr.children?(tr.children===1?'طفل':tr.children===2?'طفلان':`${tr.children} أطفال`):null].filter(Boolean).join(' · ');
 const pending=(inbox?.items??[]).filter(i=>i.status==='pending_link').length;
 return {
  inbox:inbox?{address:inbox.address,senders:`نقبل الرسائل من عناوينك الموثّقة فقط · ${senders(inbox.verifiedSenders)}`,pending:pending?pendingConfirmations(pending):null}:null,
  preferences:[
   {id:'pace',label:'الإيقاع',value:PACE[p.pace]??'غير محدد'},
   {id:'walk',label:'أقصى مشي يومي',value:Number.isFinite(p.maxWalkKm)?`${p.maxWalkKm} كم`:'غير محدد'},
   {id:'travelers',label:'المسافرون المعتادون',value:people||'غير محدد'},
   {id:'spend',label:'مستوى الإنفاق',value:SPEND[p.spendLevel]??'غير محدد'},
   {id:'interests',label:'الاهتمامات',value:(p.interests??[]).map(i=>INTEREST[i]).filter(Boolean).join(' · ')||'غير محددة'},
  ],
  toggles:[
   {id:'halalOnly',label:'مطاعم حلال فقط',hint:'حسب ما يعلنه المطعم أو الشريك',value:!!p.halalOnly},
   {id:'prayerAware',label:'مراعاة أوقات الصلاة',hint:'فواصل في الجدول وأقرب مسجد',value:!!p.prayerAware},
  ],
  excluded:(p.excludedPlaceIds??[]).length,
  revision:p.revision??null,
 };
}

module.exports={stagesView,actionsView,tripsView,nowView,accountView,pendingConfirmations};
