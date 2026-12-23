const nt=require('./new-trip-model.cjs');
const {PENDING}=require('./whole-source.cjs');

const UNAVAILABLE='لا يتوفر برنامج لهذا الطلب حاليًا. يمكنك التحقق من حالته دون بحث جديد.';
const IN_PROGRESS='يمكنك متابعة حالة الطلب من «رحلاتي». لم يُحفظ البرنامج بعد.';

function pilotStatusText(status){
 switch(status){
  case 'unavailable': return UNAVAILABLE;
  case 'running':
  case 'queued': return IN_PROGRESS;
  case 'draft_ready': return 'المسودة جاهزة للمراجعة قبل الحفظ.';
  default: return PENDING;
 }
}

function pilotWaitView(outcome,status,operatorPilot){
 return operatorPilot?{...outcome,text:pilotStatusText(status)}:outcome;
}

// The authenticated operator host owns exactly one approved case. A session
// may outlive its tab, and missing browser storage says nothing about dispatch.
async function discoverPilot(source){
 if(!source.operatorPilot)return null;
 const {requestId}=await source.get('/itineraries/request-id');
 if(typeof requestId!=='string')throw new Error(PENDING);
 const record=nt.pendingRecord(requestId,source.travelerCase?.input.destination??'مدريد وإشبيلية');
 let job;
 try{
  job=await source.get('/itineraries/jobs/'+encodeURIComponent(requestId));
 }catch(error){
  if(error?.status!==404||error.code!=='NOT_FOUND')throw error;
  const previous=nt.readPending(await source.pendingTab?.read());
  return previous?.requestId===requestId?previous:null;
 }
 if(job?.requestId!==requestId)throw new Error(PENDING);
 if(job.status==='saved'&&typeof job.savedTripId==='string'&&job.savedTripId)return null;
 return {...record,pilotStatus:job.status,uncertain:job.status==='unknown_outcome'};
}

function pilotReminder(record){
 return {
  title:'طلب المعايرة السابق',
  text:record.pilotStatus?pilotStatusText(record.pilotStatus):'تحقق من حالة الطلب السابق دون إعادة البحث.',
  cta:'استرجع الطلب السابق دون بحث جديد',
  readOnly:true,
 };
}
module.exports={discoverPilot,pilotReminder,pilotStatusText,pilotWaitView};
