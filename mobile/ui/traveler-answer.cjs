const {fullDate,clock}=require('./format.cjs');
const modes=new Map(Object.entries({
 walk:'مشي',walking:'مشي',on_foot:'مشي',flight:'طيران',air:'طيران',plane:'طيران',fly:'طيران',
 train:'قطار',rail:'قطار',metro:'مترو',subway:'مترو',tram:'ترام',bus:'حافلة',coach:'حافلة',
 car:'سيارة',driving:'سيارة',drive:'سيارة',rental_car:'سيارة مستأجرة',taxi:'سيارة أجرة',
 transit:'نقل عام',public_transport:'نقل عام',public_transit:'نقل عام',shuttle:'حافلة نقل',
 ferry:'عبّارة',boat:'قارب',bike:'دراجة',bicycle:'دراجة',cycling:'دراجة',rideshare:'سيارة عبر تطبيق',
 private_transfer:'نقل خاص',unknown:'وسيلة التنقل غير محددة'
}));
function modeLabel(mode){
 const key=mode?.trim().toLowerCase().replace(/[ -]+/g,'_');
 return modes.get(key)||mode?.trim()||'وسيلة التنقل غير محددة';
}
// Keep the provider's wall clock and offset even across midnight and date lines.
function localStamp(value){
 const match=/^(?:(\d{4}-\d{2}-\d{2})[T ])?(\d\d:\d\d(?::\d\d(?:\.\d+)?)?)(Z|[+-]\d\d:\d\d)?$/.exec(value);
 if(!match)return {date:fullDate(value)||value,clock:null};
 const [,date,time,zone]=match;
 const offset=zone==='Z'?'UTC':zone&&'UTC'+zone;
 return {date:fullDate(date)||date,clock:offset?time+' ('+offset+')':time};
}
function localText(value){
 const {date,clock}=localStamp(value);
 return [date,clock&&'\u2066'+clock+'\u2069'].filter(Boolean).join(' · ');
}
const {sameJson}=require('./program-refresh.cjs');
const causes={
 ACTIVITY_REMOVAL_CONNECTION_REVIEW:'بعد حذف الزيارة، راجع الانتقالات المتبقية',
 ACTIVITY_REPLACEMENT_CONNECTION_REVIEW:'راجع التنقل من وإلى النشاط البديل',
 ACTIVITY_REPLACEMENT_TIME_REVIEW:'راجع توقيت النشاط البديل',
 SELECTED_TRAVEL_ENTRY_REVIEW:'راجع توقيت هذه الفقرة مع رحلة السفر المختارة',
 SELECTED_TRAVEL_CONNECTION_REVIEW:'راجع توقيت الانتقال مع رحلة السفر المختارة',SELECTED_LODGING_CONNECTION_REVIEW:'راجع الانتقالات من وإلى المبيت المختار',
 SELECTED_TRAVEL_WINDOW_REVIEW:'راجع وقت الرحلة مع فترة سفرك',SELECTED_TRAVEL_RETURN_DATE_REVIEW:'تحقق من تاريخ الوصول عند العودة',
 APPOINTMENT_TRAVEL_CONFLICT:'وقت السفر يتعارض مع موعد ثابت',
 APPOINTMENT_WINDOW_UNRESOLVED:'تعذر التحقق من توافق السفر مع الموعد الثابت',
 DAY_AFTER_DEPARTURE:'أنشطة في المدينة بعد مغادرتها',
 DAY_COVERAGE_UNRESOLVED:'لم يرد برنامج لهذه الفترة',
 DAY_DATE_DUPLICATE:'تكرر التاريخ في الجدول',
 ENTRY_DURATION_UNRESOLVED:'مدة الفقرة لا تطابق وقت البداية والنهاية',
 ENTRY_TIME_BASIS_UNRESOLVED:'اختلاف طريقة تسجيل الأوقات يمنع التحقق من التداخل',
 PERIOD_BEFORE_REQUEST:'تبدأ الرحلة المقترحة قبل تاريخ الطلب',
 PERIOD_DURATION_UNRESOLVED:'المدة المقترحة تختلف عن المدة المطلوبة',
 PERIOD_UNRESOLVED:'تاريخ بداية الرحلة أو نهايتها غير محسوم',
 TRAVEL_DURATION_UNRESOLVED:'مدة السفر لا تطابق وقت المغادرة والوصول',
 APPOINTMENT_DATE_CONFLICT:'تغيّر تاريخ الموعد الثابت',APPOINTMENT_TIME_CONFLICT:'تغيّر وقت الموعد الثابت',
 APPOINTMENT_TIMING_UNRESOLVED:'توقيت الموعد الثابت يحتاج مراجعة',APPOINTMENT_UNRESOLVED:'لم يتضح موضع الموعد الثابت',
 DAY_LODGING_UNRESOLVED:'المبيت غير مرتبط بخيار محدد',DAY_STOP_UNRESOLVED:'محطة اليوم غير محسومة',
 ENTRY_OVERLAP:'تداخل في البرنامج',ENTRY_TIME_CONFLICT:'تعارض في توقيت الفقرة',ENTRY_TIMING_UNRESOLVED:'التوقيت غير محسوم',
 LODGING_CHOICE_AMBIGUOUS:'أكثر من ترشيح للمبيت',LODGING_DATE_CONFLICT:'تعارض في تواريخ الإقامة',
 TRANSPORT_LINK_UNRESOLVED:'طرفا الانتقال يحتاجان مراجعة',TRAVELER_DATE_CONFLICT:'التاريخ يخالف طلبك',
 TRAVELER_ORIGIN_CONFLICT:'نقطة البداية تخالف طلبك',TRAVELER_RETURN_CONFLICT:'العودة تخالف طلبك',
 TRAVEL_LINK_UNRESOLVED:'محطات السفر غير محسومة',TRAVEL_ORDER_CONFLICT:'تعارض في ترتيب السفر',
 TRAVEL_TIME_CONFLICT:'تعارض في أوقات السفر',TRAVEL_TIMING_UNRESOLVED:'أوقات السفر غير محسومة'
};
function explain(view,{code,id},replacement){
 if(code==='SELECTED_TRAVEL_WINDOW_REVIEW'){
  if(id==='outbound')return 'راجع وقت الوصول إلى الوجهة';
  if(id==='return')return 'راجع وقت مغادرة الوجهة للعودة';
 }
 if(code==='DAY_COVERAGE_UNRESOLVED'){
  const dates=typeof id==='string'?id.split('/').map(value=>fullDate(value)).filter(Boolean):[];
  return [causes[code],...new Set(dates)].join(' · ');
 }
 const day=view.days.find(d=>d.id===id||d.schedule.some(e=>e.id===id));
 const item=replacement&&replacement.id===id?replacement:day?.schedule.find(e=>e.id===id);
 const stay=view.lodging.find(s=>s.id===id);
 return [causes[code]??'تفصيل يحتاج مراجعة',localText(day?.date),item?.title,stay?.city].filter(Boolean).join(' · ');
}
function safeLink(value){
 try{
  const url=new URL(value);
  return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
 }catch{return null}
}
function hasTravelDetails(option){
 if(!option)return false;
 const {mode,carrier,serviceNumber,departurePlace,arrivalPlace,departure,arrival,bookingUrl,note}=option;
 return [mode,carrier,serviceNumber,departurePlace?.name,arrivalPlace?.name,departure,arrival,bookingUrl,note,
  ...(option.connections??[])].some(value=>value?.trim())||option.price!=null||option.durationMinutes!=null;
}
function hasDraftContent(view){
 if(view.days.some(day=>day.schedule.length||day.optionalIdeas?.some(idea=>idea.title?.trim())))return true;
 if(view.lodging?.some(stay=>stay.options.some(option=>option.name?.trim())))return true;
 const travel=[view.outbound,...(view.intercity??[]),view.return];
 return travel.some(segment=>hasTravelDetails(segment?.recommended)||segment?.alternatives?.some(option=>hasTravelDetails(option)));
}
function canSave(result){
 return result.status==='projected'&&result.review.conflicts.length===0&&hasDraftContent(result.view);
}
// A recovered edit may retain independent issues in an already saved trip.
// Match full diagnostics, consuming each previous occurrence only once.
function noNewConflicts(before,after){
 const remaining=[...before];
 return after.every(issue=>{
  const index=remaining.findIndex(previous=>sameJson(previous,issue));
  if(index<0)return false;
  remaining.splice(index,1);
  return true;
 });
}
function shifted(value,delta){
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
 const minutes=Number(value.slice(0,2))*60+Number(value.slice(3))+delta;
 return minutes<1440?clock(minutes):null;
}
function matchesTimeEdit(before,saved,choice){
 if(saved.status!=='projected'||!Number.isInteger(choice.delta))return false;
 const view=structuredClone(before.view);
 const entries=view.days.flatMap(day=>day.schedule).filter(entry=>entry.id===choice.id);
 if(entries.length!==1)return false;
 const [entry]=entries;
 entry.start=shifted(entry.start,choice.delta);
 if(!entry.start||entry.start!==choice.start)return false;
 if(entry.end!=null){
  entry.end=shifted(entry.end,choice.delta);
  if(!entry.end)return false;
 }
 return sameJson(view,saved.view);
}
function answerReader({get,post,generalPreview},rememberRead){
 // A second outage can outlast receiptGet. Retain only the GET and the
 // exact verification for this operation, never the approval itself.
 function verify(check){
  rememberRead?.(check);
  return check();
 }
 const id=generalPreview.requestId;
 // Only a broken GET after a write can be retried. Never repeat an approval.
 async function receiptGet(path){
  try{return await get(path)}
  catch(error){
   if(error?.unverifiedReceipt!==false||error.status!=null)throw error;
   return get(path);
  }
 }
 const readReceipt=trip=>read(trip,receiptGet);
 async function read(trip,fetchTrip=get){
  const model=trip?await fetchTrip('/trips/'+encodeURIComponent(trip.id)+'/model'):await generalPreview.read();
  if(model.requestId!==id||model.id!==trip?.id||model.revision!==(trip?.revision??1))throw new Error('Answer changed');
  return model;
 }
 async function save(draft){
  if(!canSave(draft)||draft.requestId!==id||draft.revision!==1)throw new Error('Invalid draft');
  try{await post('/itineraries/'+id+'/approve',{saveMode:'draft',baseRevision:1,acceptTentativeActivities:true})}
  catch(error){if(!error.unverifiedReceipt)throw error}
  return verify(()=>verifySave(draft));
 }
 async function verifySave(draft){
  const matches=(await receiptGet('/me/trips')).trips.filter(t=>t.requestId===id);
  if(matches.length!==1||!matches[0].id||matches[0].revision!==2)throw new Error('Missing receipt');
  const model=await readReceipt(matches[0]);
  if(model.status!=='projected'||!sameJson(model.view,draft.view)||!sameJson(model.review,draft.review))throw new Error('Answer mismatch');
  return model;
 }
 async function edit(model,choice){
  const {id:tripId,revision}=model;
  const command={activityId:choice.id,baseRevision:revision,delta:choice.delta};
  try{await post('/trips/'+encodeURIComponent(tripId)+'/reference-visit-edit/approve',command)}
  catch(error){if(!error.unverifiedReceipt)throw error}
  return verify(()=>verifyEdit(model,choice));
 }
 async function verifyEdit(model,choice){
  const saved=await readReceipt({id:model.id,revision:model.revision+1});
  if(!matchesTimeEdit(model,saved,choice)||!noNewConflicts(model.review.conflicts,saved.review.conflicts))throw new Error('Unverified change');
  return saved;
 }
 return {read,save,edit,activities:require('./answer-activities.cjs').activityApi(post,readReceipt,sameJson,verify),options:require('./answer-options.cjs').optionApi(post,readReceipt,sameJson,verify)};
}
module.exports={noNewConflicts,modeLabel,localStamp,localText,answerReader,explain,safeLink,canSave};
