// Pinned local case. Never select a case from URL, storage, or a health response.
const {sameJson}=require('./program-refresh.cjs');
const {PILOT_INPUT_ERROR}=require('./whole-source.cjs');
const REQUEST='33333333-3333-4333-8333-333333333333';
const DETAILS='الرياض إلى مدريد وإشبيلية، 22–25 يناير 2027، بالغان. موعد محمي — معايرة، متحف برادو، 23 يناير الساعة 15:00 بتوقيت مدريد لمدة ساعة.';
const LABEL='معايرة تجريبية بلا إنفاق · '+DETAILS;
function presentation(mode,readOnly=false,item=null){
 const details=item?require('./traveler-case.cjs').caseLabel(item):DETAILS;
 if(item?.mode==='recorded')return {calibrationRepair:true,calibrationLabel:details,
  calibrationBanner:'نتيجة سابقة · الحفظ والتعديل في نسخة مؤقتة',chargeNotice:'استرجاع فقط دون بحث أو دفع.'};
 if(readOnly)return {calibrationReadOnly:true,calibrationLabel:details,
  calibrationBanner:mode==='live'?'نتيجة المعايرة · قراءة فقط':'نتيجة المحاكاة · قراءة فقط',
  chargeNotice:'انتهت موافقة الإرسال. يمكنك قراءة النتيجة دون طلب جديد.'};
 if(mode==='live')return {calibrationBanner:'معايرة حية · طلب مدفوع واحد',chargeNotice:'بالضغط على «اقترح البرنامج» ترسل طلبًا مدفوعًا واحدًا يشمل البحث.',calibrationLabel:details};
 if(mode==='rehearsal')return {calibrationBanner:'محاكاة المعايرة الحية · دون إنفاق',chargeNotice:'محاكاة فقط. لن نتصل بالمزوّد.',calibrationLabel:details};
 return {calibrationLabel:LABEL};
}
const expected={
 requestId:REQUEST,origin:'الرياض',destination:'مدريد وإشبيلية',startDate:'2027-01-22',endDate:'2027-01-25',
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},consent:true,
 fixedAppointments:[{date:'2027-01-23',title:'موعد محمي — معايرة',place:'متحف برادو',start:900,duration:60}],
 activityPreferences:{interests:[]}
};

function recordedTransport(h,mode,item){
 return mode==='rehearsal'&&item?.mode==='recorded'&&require('./traveler-case.cjs').recordedRun(item.runId)&&
  h.liveCalibrationRun===item.runId&&h.calibrationRepair===true&&h.calibrationReadOnly!==true&&
  h.database==='temporary_sqlite'&&h.providerResponses==='operator-pilot-recorded'&&h.openaiConfigured===false;
}
function transportMatches(h,mode,item){
 if(item?.mode==='recorded'||h.calibrationRepair===true)return recordedTransport(h,mode,item);
 const live=mode==='live';
 const readOnly=h.calibrationReadOnly===true;
 if(readOnly&&mode===true)return false;
 if(h.openaiConfigured!==(live&&!readOnly)||h.providerResponses!==(live?'operator-pilot':'operator-pilot-test'))return false;
 if(mode===true)return h.database==='temporary_sqlite'&&h.liveCalibrationRun==null;
 return (live||mode==='rehearsal')&&h.database==='persistent_sqlite'&&h.liveCalibrationRun===(item?.runId??'MAD-SEV-CAL-03-20270122');
}
function calibrationHealth(h,mode=true,item=null){
 return h?.mode==='whole-reference-operator-pilot'&&h.fixture===true&&transportMatches(h,mode,item)&&
  h.mapsConfigured===false&&h.bookingChanges===false&&h.generationStrategy==='reference_model'&&
  h.referenceWholeJourneyVersion===2&&h.referenceVisitEditVersion===1;
}
function prepareCalibration(body,item=null){
 if(item)return require('./traveler-case.cjs').prepareCase(body,item);
 if(!sameJson(body,expected))throw Object.assign(new Error(DETAILS),{code:PILOT_INPUT_ERROR});
 const request={...body};
 delete request.activityPreferences;
 return request;
}
module.exports={REQUEST,LABEL,presentation,calibrationHealth,prepareCalibration};
