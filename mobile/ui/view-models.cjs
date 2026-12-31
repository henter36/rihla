// Pure mapping from contract payloads (contracts/openapi.yaml) to screen models.
// Screens render these models only; they never format raw payload fields themselves.
const f=require('./format.cjs');
const nav=require('./nav-policy.cjs');

const STAGES=[['plan','خطّط'],['book','احجز'],['link','اربط'],['manage','أدر']];
// Contract 0.2: done/total may be null (not measured yet) — never treated as complete.
const known=s=>!!s&&Number.isInteger(s.done)&&Number.isInteger(s.total);
const complete=s=>known(s)&&(s.total===0||s.done>=s.total);
const pct=s=>known(s)&&s.total>0?Math.max(0,Math.min(1,s.done/s.total)):0;
const UNKNOWN='غير محسوب بعد';

function pendingConfirmations(n){
 if(n<=0)return 'كل التأكيدات مربوطة';
 return f.arabicCount(n,{one:'تأكيد بالانتظار',two:'تأكيدان بالانتظار',few:k=>`${k} تأكيدات بالانتظار`,many:k=>`${k} تأكيدًا بالانتظار`});
}
function linkedCount(n){
 return f.arabicCount(n,{zero:'لا حجوزات مربوطة بعد',one:'حجز واحد مربوط',two:'حجزان مربوطان',few:k=>`${k} حجوزات مربوطة`,many:k=>`${k} حجزًا مربوطًا`});
}
function planCaption(s){
 if(!known(s))return UNKNOWN;
 return complete(s)?'البرنامج جاهز':'قيد الإعداد';
}
function bookCaption(s){
 if(!known(s))return UNKNOWN;
 return s.total?`${s.done} من ${s.total} محجوزة`:'لا حجوزات مطلوبة';
}
function linkCaption(s){
 if(known(s))return pendingConfirmations(s.total-s.done);
 // Server measures explicit links only (#69): a count without a total is shown as-is, never as progress.
 return Number.isInteger(s?.done)?linkedCount(s.done):UNKNOWN;
}
function manageCaption(trip,today){
 if(trip.phase==='during'){
  const n=f.daysBetween(trip.startDate,today),len=f.daysBetween(trip.startDate,trip.endDate);
  return n===null||len===null?'الرحلة جارية':`اليوم ${Math.min(len+1,n+1)} من ${len+1}`;
 }
 if(trip.phase==='after')return 'انتهت';
 return trip.startDate?`يبدأ ${f.shortDate(trip.startDate)}`:'بعد تحديد التواريخ';
}
function stageCaption(id,s,trip,today){
 switch(id){
  case 'plan':
   if(trip.kind==='private_reference_trip'&&known(s)&&s.done<s.total)return 'البرنامج غير مكتمل · '+s.done+' من '+s.total;
   if(trip.draftStage==='draft')return 'مسودة محفوظة · لم تُعتمد';
   return planCaption(s);
  case 'book':return bookCaption(s);
  case 'link':return linkCaption(s);
  case 'manage':return manageCaption(trip,today);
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

const ACTION_CTA={link_confirmation:'راجع واربط',book_activity:'احجز',fill_gap:'اقترح',review_route:'راجع الانتقالات',resolve_conflict:'حلّ التعارض'};
const ACTION_TONE={link_confirmation:'primary',book_activity:'warn',fill_gap:'neutral',review_route:'warn',resolve_conflict:'danger'};
function actionsView(actions){
 const items=Array.isArray(actions?.items)?[...actions.items]:[];
 items.sort((a,b)=>a.priority-b.priority);
 return items.filter(a=>ACTION_CTA[a.kind]).map(a=>({
  id:a.id,kind:a.kind,title:a.title,
  // Urgency is shown only when it came from a partner (contract: urgency.source).
  // Urgency only with a dated partner source (contract 0.2: reason + source + checkedAt).
  detail:a.urgency?.reason&&a.urgency?.source&&a.urgency?.checkedAt?`${a.urgency.reason} · حسب الشريك`:(a.detail??null),
  cta:ACTION_CTA[a.kind],tone:ACTION_TONE[a.kind],target:a.target??{},
 }));
}

const placeName=t=>t.destination??'رحلة بلا وجهة بعد';
function tripDates({kind,startDate,endDate}){
 if(kind!=='private_reference_trip')return f.dateRange(startDate,endDate);
 const start=f.fullDate(startDate),end=f.fullDate(endDate);
 if(!start&&!end)return 'تواريخ السفر غير محددة';
 if(!start)return 'البداية غير محددة · النهاية '+end;
 if(!end)return 'البداية '+start+' · النهاية غير محددة';
 if(startDate===endDate)return start;
 if(startDate.slice(0,4)!==endDate.slice(0,4))return start+' – '+end;
 return f.dateRange(startDate,endDate)+' '+endDate.slice(0,4);
}
function otherTripView(t){
 if(t.kind==='private_reference_trip'&&t.phase==='before'){
  const warning=t.readiness==='draft'?'مسودة · فيها انتقال غير متحقق':null;
  const subtitle=[tripDates(t),t.proposedDates&&warning].filter(Boolean).join(' · ');
  const tag=t.proposedDates?'فترة مقترحة':warning;
  return {id:t.id,title:placeName(t),subtitle,tag,cta:null};
 }
 if(t.readiness==='draft'){return {id:t.id,title:placeName(t),subtitle:f.dateRange(t.startDate,t.endDate),tag:'مسودة · فيها انتقال غير متحقق',cta:null}}
 if(t.phase==='planning')return {id:t.id,title:placeName(t),subtitle:t.startDate?`مسودة · ${f.dateRange(t.startDate,t.endDate)}`:'مسودة · التواريخ غير محددة',tag:'مسودة',cta:null};
 if(t.phase==='after')return {id:t.id,title:placeName(t),subtitle:['انتهت',f.monthYear(t.startDate),f.tripLength(t.startDate,t.endDate)].filter(Boolean).join(' · '),tag:null,cta:'استخدمها قالبًا'};
 return {id:t.id,title:placeName(t),subtitle:f.dateRange(t.startDate,t.endDate)??'',tag:null,cta:null};
}

function tripsView({trips,actions,today,actionsUnavailable=false}){
 const list=trips?.trips??[];
 const focus=nav.focusTrip(list);
 const actionItems=focus?actionsView(actions):[];
 const warnings=[];
 // When the actions failed to load (#411) the count cannot be compared; the shell says so instead.
 if(focus&&!actionsUnavailable&&Number.isInteger(focus.actionCount)&&focus.actionCount!==actionItems.length)
  warnings.push(`عدد الإجراءات في الملخص (${focus.actionCount}) لا يطابق القائمة (${actionItems.length})`);
 const book=focus?.stages?.book;
 let countdown=null;
 if(focus?.phase==='before'){countdown=f.inDays(f.daysBetween(today,focus.startDate))}
 if(focus?.phase==='during'){countdown='الرحلة جارية'}
 if(focus?.proposedDates)countdown='فترة مقترحة';
 if(focus?.readiness==='draft'){countdown='مسودة · فيها انتقال غير متحقق'}
 const remainingBookings=known(book)?Math.max(0,book.total-book.done):0;
 return {
  empty:!focus,
  phase:nav.phaseOf(focus),
  badge:nav.badgeLabel(focus&&focus.phase!=='after'?actionItems.length:0),
  focus:focus&&{
   id:focus.id,title:placeName(focus),
   countdown,
   meta:[tripDates(focus),f.tripLength(focus.startDate,focus.endDate),f.travelers(focus.travelers)].filter(Boolean).join(' · '),
   image:focus.image??null,
   // A trip the model planned holds no booking, link or manage state (#557): its plan only.
   stages:focus.kind==='private_reference_trip'?stagesView(focus,today).filter(s=>s.id==='plan'):stagesView(focus,today),
   primaryCta:'افتح البرنامج',
   secondaryCta:remainingBookings>0&&focus.phase!=='after'?`أكمل الحجز (${remainingBookings})`:null,
  },
  actions:actionItems,
  others:list.filter(t=>t!==focus).map(otherTripView),
  startOptions:[
   // Only starts that work today (#34); import and destination comparison return when built.
   {id:'plan',title:'خطّط رحلة جديدة',hint:'الوجهة والتواريخ والاهتمامات، ونقترح برنامج كل يوم'},
  ],
  warnings,
 };
}

const dayUnit=n=>(n===null?'':f.arabicCount(n,{zero:'يوم',one:'يوم',two:'يومان',few:()=>'أيام',many:()=>'يومًا'}));
// before_trip (contract 0.3): items for a trip more than 7 days away.
const CHECK_GROUPS=[['before_trip','قبل السفر'],['this_week','هذا الأسبوع'],['three_days_before','قبل السفر بـ 3 أيام'],['travel_day','يوم السفر']];
// «الآن» before the trip: countdown, departure line and the checklist groups.
function departureLine(b,trip){
 if(b.departure?.source==='linked_confirmation')return `الإقلاع ${f.dayDate(b.departure.date)} · ${f.clock(b.departure.minute)}`;
 return trip?.startDate?`السفر ${f.dayDate(trip.startDate)} · الوقت بعد ربط تأكيد الطيران`:null;
}
function beforeView(now,trip){
 const b=now.before??{};
 const n=Number.isInteger(b.daysUntil)?b.daysUntil:null;
 return {
  mode:'before',destination:trip?placeName(trip):'',
  countdownNumber:n,countdownUnit:dayUnit(n),
  departure:departureLine(b,trip),
  liveFrom:trip?.startDate?`تتحول هذه الشاشة إلى مرافق حي صباح ${f.shortDate(trip.startDate)}`:null,
  groups:CHECK_GROUPS.map(([id,label])=>({id,label,items:(b.checklist??[]).filter(c=>c.group===id).map(c=>({id:c.id,title:c.title,done:!!c.done,target:c.target??null}))})).filter(g=>g.items.length),
 };
}
function duringView(now){
 const d=now.during??{};
 const leaveAt=f.clock(d.leaveAtMinute);
 return {mode:'during',current:d.current?.title??null,next:d.next?.title??null,nextAt:f.clock(d.next?.startMinute),leaveAt,
  // No estimate → say so; never invent a departure time.
  leaveHint:leaveAt?null:'وقت المغادرة غير محسوب بعد',suggestion:d.suggestion?.text??null,offline:!!d.offline};
}
function draftNow(plan){
 const fixed=[];
 if(plan?.version===3 && plan.readiness==='draft'){
  for(const day of plan.days){
   for(const visit of day.visits){
    if(visit.kind==='protected'){fixed.push([f.dayDate(day.date),f.clock(visit.start),visit.title].join(' · '))}
   }
  }
 }
 return {mode:'idle',title:'مسودة، غير جاهزة للتنفيذ',hint:fixed.length?'مواعيدك الثابتة\n'+fixed.join('\n'):'راجع المسودة في «رحلاتي» قبل الانطلاق.'};
}
function nowView({now,trip,unavailable=false,draftPlan}){
 if(trip?.readiness==='draft'){return draftNow(draftPlan)}
 // A failed load is not «no trip» (#411): say it could not be loaded.
 if(unavailable&&trip)return {mode:'unavailable',title:'تعذر تحميل «الآن»',hint:'بقية التطبيق يعمل، وبرنامج الرحلة متاح من «رحلاتي».'};
 if(!now||now.phase==='none'||now.phase==='planning')return {mode:'idle',title:'لا رحلة قريبة',hint:'ابدأ رحلة من «رحلاتي» وستظهر هنا قائمة التجهيز.'};
 if(now.phase==='before')return beforeView(now,trip);
 if(now.phase==='during')return duringView(now);
 return {mode:'after',title:'انتهت الرحلة',hint:'يمكنك استخدامها قالبًا لرحلة جديدة من «رحلاتي».'};
}

const PACE={relaxed:'هادئ · 3–4 أنشطة يوميًا',moderate:'متوسط · 4–5 أنشطة',intense:'مكثف · 6 أنشطة فأكثر'};
const SPEND={budget:'اقتصادي',moderate:'متوسط',premium:'مرتفع'};
const INTEREST={history:'تاريخ',nature:'طبيعة',markets:'أسواق',food:'طعام',art:'فن',family:'عائلي',shopping:'تسوق',culture:'ثقافة',workshops:'ورش عمل',local_experiences:'تجارب محلية',sport:'رياضة'};
const senders=n=>f.arabicCount(n,{zero:'لا عناوين',one:'عنوان واحد',two:'عنوانان',few:k=>`${k} عناوين`,many:k=>`${k} عنوانًا`});
function accountView({preferences,inbox}){
 const p=preferences??{};
 const tr=p.travelers??{};
 const people=[
  tr.adults?f.arabicCount(tr.adults,{one:'بالغ',two:'بالغان',few:k=>`${k} بالغين`,many:k=>`${k} بالغًا`}):null,
  tr.children?f.arabicCount(tr.children,{one:'طفل',two:'طفلان',few:k=>`${k} أطفال`,many:k=>`${k} طفلًا`}):null,
 ].filter(Boolean).join(' · ');
 const pending=(inbox?.items??[]).filter(i=>i.status==='pending_link').length;
 return {
  available:!!preferences,
  inbox:!inbox?null:(inbox.status==='not_configured'||!inbox.address)
   ?{configured:false,message:'بريد الحجوزات غير مفعّل بعد. عند تفعيله تحصل على عنوان خاص تحوّل إليه تأكيداتك.'}
   :{configured:true,address:inbox.address,senders:`نقبل الرسائل من عناوينك الموثّقة فقط · ${senders(inbox.verifiedSenders)}`,pending:pending?pendingConfirmations(pending):null},
  preferences:[
   {id:'pace',label:'الإيقاع',value:PACE[p.pace]??'غير محدد'},
   {id:'walk',label:'أقصى مشي يومي',value:Number.isFinite(p.maxWalkKm)?`${p.maxWalkKm} كم`:'غير محدد'},
   {id:'travelers',label:'المسافرون المعتادون',value:people||'غير محدد'},
   {id:'spend',label:'مستوى الإنفاق',value:SPEND[p.spendLevel]??'غير محدد'},
   {id:'interests',label:'الاهتمامات',value:(p.interests??[]).map(i=>INTEREST[i]).filter(Boolean).join(' · ')||'غير محددة'},
  ],
  toggles:[
   {id:'halalOnly',label:'مطاعم حلال فقط',hint:p.halalOnly==null?'غير محدد':'حسب ما يعلنه المطعم أو الشريك',value:p.halalOnly===true},
   {id:'prayerAware',label:'مراعاة أوقات الصلاة',hint:p.prayerAware==null?'غير محدد':'فواصل في الجدول وأقرب مسجد',value:p.prayerAware===true},
  ],
  excluded:(p.excludedPlaceIds??[]).length,
  revision:p.revision??null,
 };
}

// «رحلاتي» with no trip (#411 P0): the ways in that work now, named as the v28 doors on «البداية»
// (owner, 14 Dec). Planning needs the server; a booking is forwarded from «حسابي», which says how.
const DOOR=Object.fromEntries(require('./home-model.cjs').DOORS.map(d=>[d.id,d]));
function emptyEntries({canPlan=false,canForward=false}={}){
 const out=[];
 if(canPlan)out.push({id:'plan',title:DOOR.destination.title,hint:DOOR.destination.text});
 if(canForward)out.push({id:'booking',title:DOOR.booking.title,hint:'حوّل تأكيد الحجز إلى عنوانك، ونبني البرنامج حوله'});
 return out;
}

module.exports={stagesView,actionsView,tripsView,nowView,accountView,pendingConfirmations,emptyEntries};
