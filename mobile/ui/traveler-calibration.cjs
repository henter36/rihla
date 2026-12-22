// Proposed offline run only. Never select a case from URL, storage, or a health response.
const {sameJson}=require('./program-refresh.cjs');
const {PILOT_INPUT_ERROR}=require('./whole-source.cjs');
const REQUEST='33333333-3333-4333-8333-333333333333';
const LABEL='معايرة تجريبية بلا إنفاق · الرياض إلى مدريد وإشبيلية، 22–25 يناير 2027، بالغان. موعد محمي — معايرة، متحف برادو، 23 يناير الساعة 15:00 بتوقيت مدريد لمدة ساعة.';
const expected={
 requestId:REQUEST,origin:'الرياض',destination:'مدريد وإشبيلية',startDate:'2027-01-22',endDate:'2027-01-25',
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},consent:true,
 fixedAppointments:[{date:'2027-01-23',title:'موعد محمي — معايرة',place:'متحف برادو',start:900,duration:60}],
 activityPreferences:{interests:[]}
};

function calibrationHealth(h){
 return h?.mode==='whole-reference-operator-pilot'&&h.providerResponses==='operator-pilot-test'&&
  h.fixture===true&&h.database==='temporary_sqlite'&&h.openaiConfigured===false&&h.mapsConfigured===false&&
  h.bookingChanges===false&&h.generationStrategy==='reference_model'&&h.referenceWholeJourneyVersion===2&&
  h.referenceVisitEditVersion===1;
}
function prepareCalibration(body){
 if(!sameJson(body,expected))throw Object.assign(new Error(LABEL),{code:PILOT_INPUT_ERROR});
 const request={...body};
 delete request.activityPreferences;
 return request;
}
module.exports={REQUEST,LABEL,calibrationHealth,prepareCalibration};
