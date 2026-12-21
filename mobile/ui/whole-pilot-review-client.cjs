// #800: no traveler state, generic API adapter, save identity or network retry.
const {planView}=require('./reference-plan-view.cjs');
const {wholePlan,journeyRows}=require('./whole-journey.cjs');
const {fullDate}=require('./format.cjs');
const REQUEST='6e1dccfe-de15-4bde-baa4-506254ae67b8';
const PATH='/reference-whole-pilot-review/'+REQUEST;
const TOKEN=/^rihla-fixture-[a-f0-9]{64}$/;
const ERROR='تعذّر عرض نتيجة المراجعة. تحقق من الجلسة ومصدرها المحلي؛ لم يُرسل طلب إعداد.';
const ONLY='مرشح للمراجعة فقط — غير قابل للحفظ، حتى إذا تغيّر حكم الفحص الحالي.';
// Only local copy is shown. Never forward an upstream message, URL or token.
const failures=new Map([
 [401,'الجلسة غير صالحة أو انتهت. أدخل رمز الجلسة الحالي من نافذة المشغّل.'],
 [404,'مسار المراجعة غير متاح لهذه الجلسة. تحقّق من عنوان صفحة المشغّل.'],
 [409,'تعذّر التحقق من ملفّي السجل. راجع مجلد Sol-02 وبصمتَي الملفين في السجل المستقل.'],
 [503,'تعذّر الوصول إلى النتيجة. تأكد من تشغيل خادم المراجعة المحلي واتصال الواجهة به.']
]);
class ReviewReadError extends Error {
 constructor(status){super(failures.get(status)??ERROR)}
}
function reviewErrorMessage(error,timedOut=false){
 if(timedOut)return 'انتهت مهلة القراءة. تحقّق من اتصال خادم المراجعة المحلي قبل المحاولة مجددًا.';
 return error instanceof ReviewReadError?error.message:ERROR;
}
function requireMatch(ok){if(!ok)throw new Error(ERROR)}

function localOrigin(origin){
 const match=typeof origin==='string'&&/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(origin);
 return !!match&&Number(match[1])<=65535;
}
const keys=(o,names)=>o!=null&&typeof o==='object'&&!Array.isArray(o)&&
 Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k));
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const string=v=>typeof v==='string'&&v.length>0;
const optionalString=v=>v===null||typeof v==='string';
const boolean=v=>typeof v==='boolean';
const DIAG=['code','dayId','subjectId'];
const LEG=['legId','claimIndex','retained','exclusion','diagnostics'];
const DAY=['dayId','claimed','projected','excluded','unmatchedProjected','legs'];
const ENVELOPE=['kind','requestId','recordedTransport','recordedModel','reportedModel','recordedSearchObserved',
 'providerExecutionVerified','independentReview','recordedResult','currentResult','resultMatches','projectionMatches',
 'metricsMatch','candidateDisplay','candidate','issues','pending','dailyLegAudit','eligibleForSave','bookingExecuted','providerCalls'];

function diagnostic(d){return keys(d,DIAG)&&string(d.code)&&optionalString(d.dayId)&&optionalString(d.subjectId)}
function validLeg(l,i){
 const reason=l?.retained?l.exclusion===null:['UNVERIFIED_EVENT_ENDPOINT','UNEXPLAINED_PROJECTION_DIFFERENCE'].includes(l?.exclusion);
 return keys(l,LEG)&&string(l.legId)&&l.claimIndex===i&&boolean(l.retained)&&reason&&
  Array.isArray(l.diagnostics)&&l.diagnostics.every(code=>string(code));
}
function validDay(d){
 if(!keys(d,DAY)||!string(d.dayId)||![d.claimed,d.projected,d.excluded,d.unmatchedProjected].every(n=>integer(n))||
  !Array.isArray(d.legs)||!d.legs.every((leg,i)=>validLeg(leg,i)))return false;
 const kept=d.legs.filter(l=>l.retained).length;
 return d.claimed===d.legs.length&&d.excluded===d.claimed-kept&&d.projected===kept+d.unmatchedProjected;
}
function validRecord(e){
 return keys(e,ENVELOPE)&&e.kind==='whole_pilot_review_only'&&e.requestId===REQUEST&&
  e.recordedModel==='gpt-6.2-sol'&&['configured_provider','injected_test'].includes(e.recordedTransport)&&
  optionalString(e.reportedModel)&&boolean(e.recordedSearchObserved)&&e.providerExecutionVerified===false&&
  e.independentReview==='pending'&&e.eligibleForSave===false&&e.bookingExecuted===false&&e.providerCalls===0;
}
function validComparison(e){
 return e.recordedResult==='review_needed'&&boolean(e.resultMatches)&&boolean(e.projectionMatches)&&boolean(e.metricsMatch)&&
  (e.currentResult==='review_needed'?e.resultMatches===true:e.currentResult==='conditional_draft'&&
  e.resultMatches===false&&e.projectionMatches===false);
}
function validAudit(e){
 return Array.isArray(e.issues)&&e.issues.every(d=>diagnostic(d))&&Array.isArray(e.pending)&&e.pending.every(d=>diagnostic(d))&&
  Array.isArray(e.dailyLegAudit)&&e.dailyLegAudit.every(d=>validDay(d));
}
const reasons={
 UNVERIFIED_EVENT_ENDPOINT:'طرف الوصلة مرتبط بفعالية غير مؤكدة',
 UNEXPLAINED_PROJECTION_DIFFERENCE:'فرق غير مفسّر في إسقاط الوصلة',
 WHOLE_DAILY_EVENT_REVIEW:'موعد فعالية يحتاج مراجعة',
 WHOLE_DAILY_PLAN_SHAPE_REVIEW:'بنية برنامج اليوم تحتاج مراجعة',
 WHOLE_DAILY_TRANSPORT_OVERLAP:'تداخل انتقال يومي مع النقل الرئيسي',
 WHOLE_DAILY_TRANSPORT_UNKNOWN:'انتقال يومي غير محسوم',
 LEG_MISSING:'وصلة انتقال مفقودة',
 LEG_ADJACENCY_REVIEW:'الوصلة لا تطابق ترتيب الزيارات',
 LEG_DAY_REPRESENTATION_REVIEW:'توقيت الوصلة لا يطابق اليوم',
 LEG_TIME_ARITHMETIC:'مدة الوصلة لا تطابق توقيتها',
 LEG_WINDOW_CONFLICT:'تعارض الوصلة مع وقت الزيارة',
 WHOLE_TRANSPORT_ID_REUSED:'معرّف وصلة مكرر',
 PROTECTED_CONFLICT:'تعارض مع موعد محمي',
 PROTECTED_MISSING:'موعد محمي مفقود',
 DAY_ORDER_OR_ID_REVIEW:'ترتيب الأيام أو هويتها يحتاج مراجعة',
 DAY_TIME_REPRESENTATION_REVIEW:'توقيت اليوم يحتاج مراجعة',
 SUBJECT_ID_DUPLICATE:'هوية عنصر مكررة',
 VISIT_ORDER_OR_OVERLAP:'تداخل أو ترتيب زيارات غير متسق',
 VISIT_OUTSIDE_DAY:'زيارة خارج حدود اليوم',
 WHOLE_DATE_COVERAGE_INVALID:'تغطية تواريخ غير متطابقة',
 WHOLE_DATE_COVERAGE_PARTIAL:'تغطية تواريخ ناقصة',
 WHOLE_DAY_BINDING_INVALID:'ارتباط اليوم بالمدينة غير متسق',
 WHOLE_DAY_BINDING_MISSING:'ارتباط اليوم بالمدينة مفقود',
 WHOLE_DAY_LODGING_BINDING_INVALID:'ارتباط اليوم بالمبيت غير متسق',
 WHOLE_DAY_LODGING_BINDING_MISSING:'ارتباط اليوم بالمبيت مفقود',
 WHOLE_DESTINATION_CONTEXT_REVIEW:'الوجهة تحتاج مراجعة',
 WHOLE_LODGING_CLAIM_REVIEW:'ادعاء المبيت يحتاج مراجعة',
 WHOLE_LODGING_ID_INVALID:'هوية مبيت غير متسقة',
 WHOLE_LODGING_NIGHTS_INVALID:'ليالي المبيت غير متسقة',
 WHOLE_LODGING_NIGHT_DUPLICATE:'ليلة مبيت مكررة',
 WHOLE_LODGING_NIGHT_UNKNOWN:'مبيت ليلة غير محسوم',
 WHOLE_LODGING_OPTION_ID_INVALID:'هوية خيار مبيت غير متسقة',
 WHOLE_LODGING_SELECTION_INVALID:'اختيار المبيت غير متسق',
 WHOLE_LODGING_SELECTION_UNKNOWN:'اختيار المبيت غير محسوم',
 WHOLE_OPTION_CONTEXT_REVIEW:'خيار مبدئي يحتاج مراجعة',
 WHOLE_ORIGIN_CONTEXT_REVIEW:'مدينة الانطلاق تحتاج مراجعة',
 WHOLE_REQUEST_MOBILITY_REVIEW:'ملاءمة التنقل للطلب تحتاج مراجعة',
 WHOLE_REQUEST_WINDOW_REVIEW:'حدود وقت الطلب تحتاج مراجعة',
 WHOLE_STOP_CONTEXT_INVALID:'بيانات محطة الرحلة غير متسقة',
 WHOLE_STOP_ID_INVALID:'هوية محطة غير متسقة',
 WHOLE_STOP_MISSING:'محطة رحلة مفقودة',
 WHOLE_TRANSPORT_CHAIN_INCOMPLETE:'سلسلة التنقل الرئيسي ناقصة',
 WHOLE_TRANSPORT_CHAIN_MISMATCH:'ترتيب التنقل الرئيسي غير متسق',
 WHOLE_TRANSPORT_CLAIM_REVIEW:'ادعاء التنقل الرئيسي يحتاج مراجعة',
 WHOLE_TRANSPORT_ID_INVALID:'هوية تنقل رئيسي غير متسقة',
 WHOLE_TRANSPORT_LOCAL_DATE_MISMATCH:'تاريخ التنقل المحلي غير متطابق',
 WHOLE_TRANSPORT_ORDER_CONFLICT:'تعارض ترتيب التنقل الرئيسي',
 WHOLE_TRANSPORT_TIME_ARITHMETIC:'مدة التنقل الرئيسي لا تطابق توقيته',
 WHOLE_TRANSPORT_TIME_INVALID:'توقيت التنقل الرئيسي غير صالح',
 WHOLE_TRANSPORT_TIMING_UNKNOWN:'توقيت التنقل الرئيسي غير محسوم',
 WHOLE_VISIT_LOCAL_TIME_REVIEW:'توقيت الزيارة المحلي يحتاج مراجعة',
 WHOLE_VISIT_TRANSPORT_OVERLAP:'تداخل زيارة مع نقل رئيسي',
};
const reason=code=>Object.hasOwn(reasons,code)?reasons[code]:'ملاحظة إضافية تحتاج مراجعة';
// Distinguish identical repeated claims without changing keys when unrelated
// diagnostics are inserted or reordered. These identities are not display text.
function occurrenceKey(counts,identity){
 const signature=JSON.stringify(identity);
 const count=(counts.get(signature)??0)+1;
 counts.set(signature,count);
 return JSON.stringify([signature,count]);
}
function auditLeg(l){
 const counts=new Map();
 return {number:l.claimIndex+1,retained:l.retained,reason:l.retained?null:reason(l.exclusion),
  diagnostics:l.diagnostics.map(code=>({key:occurrenceKey(counts,[code]),text:reason(code)}))};
}
function auditDay(d,index){
 return {number:index+1,claimed:d.claimed,projected:d.projected,excluded:d.excluded,
  unmatched:d.unmatchedProjected,legs:d.legs.map(leg=>auditLeg(leg))};
}
function diagnosticViews(diagnostics,days){
 const counts=new Map();
 return diagnostics.map(d=>{
  const index=days.findIndex(day=>day.dayId===d.dayId);
  return {key:occurrenceKey(counts,[d.code,d.dayId,d.subjectId]),day:index<0?null:index+1,text:reason(d.code)};
 });
}
// Same day/transport cards, but no draft summary, external links or save affordance.
function reviewProgram(candidate){
 try{
  const plan=wholePlan({journey:candidate});
  if(!plan)return null;
  const view=planView(plan);
  for(const day of view.days){
   if(!fullDate(day.date))return null;
   journeyRows(candidate,day.id);
   day.items=day.items.map(item=>item.type==='visit'?{...item,map:null,source:null}:item);
  }
  return {view:{...view,summary:null},journey:candidate};
 }catch{return null}
}
function modelLabel(model){
 if(model===null||model==='')return 'غير مذكور في السجل';
 // Only a model name is expected, never arbitrary diagnostic text.
 return /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(model)?model:'اسم النموذج غير قابل للعرض';
}
function reviewView(e){
 requireMatch(validRecord(e)&&validComparison(e)&&validAudit(e));
 const structured=e.candidateDisplay==='structured';
 requireMatch(structured?e.candidate!=null:e.candidateDisplay==='diagnostics_only'&&e.candidate===null);
 const program=structured?reviewProgram(e.candidate):null;
 const mismatch=!e.resultMatches||!e.projectionMatches||!e.metricsMatch;
 return {program,structured,
  synthetic:e.recordedTransport==='injected_test',recordedModel:modelLabel(e.recordedModel),reportedModel:modelLabel(e.reportedModel),
  searchObserved:e.recordedSearchObserved,changed:e.currentResult==='conditional_draft',mismatch,
  comparisons:[{label:'الحكم',matches:e.resultMatches},{label:'المرشح',matches:e.projectionMatches},{label:'القياسات',matches:e.metricsMatch}],
  issues:diagnosticViews(e.issues,e.dailyLegAudit),pending:diagnosticViews(e.pending,e.dailyLegAudit),
  audit:e.dailyLegAudit.map((day,index)=>auditDay(day,index)),notice:ONLY};
}
async function readReview({origin,token,fetcher=globalThis.fetch,signal}){
 requireMatch(localOrigin(origin)&&typeof token==='string'&&TOKEN.test(token));
 const response=await fetcher(origin+PATH,{method:'GET',headers:{Authorization:'Bearer '+token},
  mode:'same-origin',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal});
 if(response.ok!==true)throw new ReviewReadError(response.status);
 return reviewView(await response.json());
}
module.exports={PATH,REQUEST,ERROR,ONLY,localOrigin,reviewView,readReview,reviewErrorMessage};
