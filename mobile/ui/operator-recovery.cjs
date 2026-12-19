const nt=require('./new-trip-model.cjs');
const {PENDING}=require('./whole-source.cjs');

// The authenticated operator host owns exactly one approved case. A session
// may outlive its tab, and missing browser storage says nothing about dispatch.
async function discoverPilot(source){
 if(!source.operatorPilot)return null;
 const {requestId}=await source.get('/itineraries/request-id');
 if(typeof requestId!=='string')throw new Error(PENDING);
 const record=nt.pendingRecord(requestId,'مدريد وإشبيلية');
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
 return {...record,uncertain:job.status==='unknown_outcome'};
}

function pilotReminder(record){
 return {
  title:'طلب المعايرة السابق',
  text:record.uncertain?PENDING:'يمكنك استرجاع حالة الطلب السابق دون إعادة البحث.',
  cta:'استرجع الطلب السابق دون بحث جديد',
  readOnly:true,
 };
}
module.exports={discoverPilot,pilotReminder};
