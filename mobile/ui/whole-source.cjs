// The dedicated #603 operator uses the same UI routes as the synthetic whole host,
// but its advertised mode is not evidence that a paid provider call occurred.
const OPERATOR_MODE='whole-reference-operator-pilot';
const OPERATOR_RESPONSES=new Set(['operator-pilot','operator-pilot-test','operator-pilot-recorded']);
const LOCAL=/^http:\/\/(?:127\.0\.0\.1|localhost):8788$/;
const WHOLE_TOKEN=/^rihla-fixture-[a-f0-9]{64}$/;

function wholeSource(health){
  if(health?.fixture!==true||health.generationStrategy!=='reference_model'||health.referenceWholeJourneyVersion!==2)return null;
  if(health.mode===OPERATOR_MODE&&OPERATOR_RESPONSES.has(health.providerResponses))return health.providerResponses;
  return health.providerResponses==='synthetic'&&health.mode!==OPERATOR_MODE?'synthetic':null;
}
function isOperatorPilot(health){
  return OPERATOR_RESPONSES.has(wholeSource(health));
}
function validateOperatorConnection(base,token,health){
  const marked=health?.mode===OPERATOR_MODE||OPERATOR_RESPONSES.has(health?.providerResponses);
  if(marked&&(!isOperatorPilot(health)||!LOCAL.test(base)||!WHOLE_TOKEN.test(token))){
    throw new Error('اتصال معايرة الرحلة غير مطابق للخادم المحلي أو رمز الجلسة المؤقت.');
  }
  return marked;
}
const PENDING='لم تتضح نتيجة المعايرة. تحقق من الطلب السابق فقط؛ لن نعيد إرساله.';
const PILOT_CASE='المعايرة المصرح بها: الرياض إلى مدريد وإشبيلية، من 22 إلى 25 ديسمبر 2026، بالغان وطفل. اترك خيارات الطيران والمبيت وجدول اليوم للنموذج.';
// The dedicated host checks the approved normalized context. An empty UI preferences
// object is not equivalent to omitted preferences in that contract. Do not add
// any defaults or silently discard a traveler choice.
const PILOT_INPUT_ERROR='OPERATOR_CASE_NOT_SENT';
function prepareOperatorRequest(body){
  const valid=body?.origin==='الرياض'&&body.destination==='مدريد وإشبيلية'&&
    body.startDate==='2026-12-22'&&body.endDate==='2026-12-25'&&
    body.travelers?.adults===2&&body.travelers.children===1;
  const emptyPreferences=body?.activityPreferences?.interests?.length===0&&Object.keys(body.activityPreferences).length===1;
  if(!valid||!emptyPreferences||Object.keys(body.planning??{}).length!==0||body.fixedAppointments?.length!==0){
    throw Object.assign(new Error(PILOT_CASE),{code:PILOT_INPUT_ERROR});
  }
  const request={...body};
  delete request.activityPreferences;
  return request;
}
module.exports={prepareOperatorRequest,PILOT_INPUT_ERROR,wholeSource,isOperatorPilot,validateOperatorConnection,PENDING,PILOT_CASE};
