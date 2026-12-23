// Fixed public calibration inputs only. No provider, receipts, results or sources.
// The launcher selects one case by trusted operator configuration, not HTTP.
export const CALIBRATION_DECISION_URL='https://github.com/henter36/rihla/issues/603#issuecomment-7979440879';
const cases=[
 {number:'04',runId:'MAD-SEV-CAL-04-20270122',requestId:'44444444-4444-4444-8444-444444444444',
  destination:'مدريد وإشبيلية',startDate:'2027-01-22',endDate:'2027-01-25',zone:'Europe/Madrid',
  cities:[['مدريد','Madrid'],['إشبيلية','اشبيلية','Sevilla','Seville']],
  fixedAppointments:[{date:'2027-01-23',title:'موعد محمي — معايرة',place:'متحف برادو',start:900,duration:60}],
  scenario:{preferences:'رحلة يومية بين مدريد وإشبيلية والعودة إلى المبيت؛ لا طيران أو مبيت محددان مسبقًا.'}},
 {number:'05',runId:'CPT-CAL-05-20270215',requestId:'55555555-5555-4555-8555-555555555555',
  destination:'كيب تاون',startDate:'2027-02-15',endDate:'2027-02-20',zone:'Africa/Johannesburg',
  cities:[['كيب تاون','Cape Town']],children:1,mobility:{kind:'prefer',modes:['car','walk']},
  activityPreferences:{interests:['nature','family','markets','food','local_experiences'],childAges:[3]},
  scenario:{arrival:{earliest:'2027-02-15T12:00:00+02:00',latest:'2027-02-15T12:00:00+02:00'},
   departure:{earliest:'2027-02-20T18:00:00+02:00',latest:'2027-02-20T18:00:00+02:00'},
   preferences:'وصول ومغادرة مطار بتوقيت محلي (مدخل اختبار لا حجز). الأوقات المدخلة ثابتة، استخدمها كما هي ولا تستبدلها بوقت رحلة منشورة؛ اترك الحجز والتوفر غير محسومين. سيارة مستأجرة؛ ميزانية متوسطة إلى مرتفعة؛ طبيعة وحيوانات وقرى وأسواق وتجارب عائلية ومطاعم. راجع الطقس الموسمي والبدائل والطرق والمواقف وساعات العمل؛ لا ادعاء توقع يومي بعيد.'}},
 {number:'06',runId:'PAR-CAL-06-20270202',requestId:'66666666-6666-4666-8666-666666666666',
  destination:'باريس',startDate:'2027-02-02',endDate:'2027-02-06',zone:'Europe/Paris',
  cities:[['باريس','Paris']],basePlace:'مبيت اختباري قرب محطة Châtelet–Les Halles',
  mobility:{kind:'prefer',modes:['transit','walk']},
  fixedAppointments:[{date:'2027-02-04',title:'موعد زيارة محمي — معايرة حجز اصطناعي',place:'قرب محطة Châtelet–Les Halles',start:840,duration:120}],
  activityPreferences:{interests:['food','culture','local_experiences']},
  scenario:{arrival:{earliest:'2027-02-02T12:00:00+01:00',latest:'2027-02-02T14:00:00+01:00'},
   departure:{earliest:'2027-02-06T16:00:00+01:00',latest:'2027-02-06T18:00:00+01:00'},
   preferences:'نوافذ النقل والمبيت المحدد قرب محطة وسط المدينة والموعد المحمي مدخلات محاكاة حجز لا حجوزات حقيقية. ميزانية متوسطة؛ نقل عام ومطاعم وأحياء وتجارب غير تقليدية.'}},
 {number:'07',runId:'TYO-CAL-07-20270318',requestId:'77777777-7777-4777-8777-777777777777',
  destination:'طوكيو',startDate:'2027-03-18',endDate:'2027-03-25',zone:'Asia/Tokyo',
  cities:[['طوكيو','Tokyo','東京']],mobility:{kind:'prefer',modes:['rail','walk']},
  scenario:{arrival:{earliest:'2027-03-18T17:00:00+09:00',latest:'2027-03-18T17:00:00+09:00'},
   departure:{earliest:'2027-03-24T23:30:00+09:00',latest:'2027-03-24T23:30:00+09:00'},
   returnArrivalDate:'2027-03-25',returnArrivalZone:'Asia/Riyadh',
   preferences:'مواعيد سفر افتراضية لا رحلة مؤكدة. الأوقات المدخلة ثابتة، استخدمها كما هي ولا تستبدلها بوقت رحلة منشورة؛ اترك الحجز والتوفر غير محسومين. قطارات ومشي ورحلة خارج المدينة وخيارات أكثر من منطقة مبيت؛ مواسم وبدائل دون توقعات جوية يومية بعيدة أو ادعاء توفر. اليوم الأخير في مدينة الانطلاق بعد العودة الليلية.'}},
 {number:'08',runId:'IST-CAL-08-20270205',requestId:'88888888-8888-4888-8888-888888888888',
  destination:'إسطنبول',startDate:'2027-02-05',endDate:'2027-02-07',zone:'Europe/Istanbul',
  cities:[['إسطنبول','اسطنبول','Istanbul','İstanbul']],
  activityPreferences:{interests:['markets','food','local_experiences']},
  scenario:{totalBudget:{amount:3500,currency:'SAR'},
   preferences:'ميزانية مستهدفة للرحلة كاملة لبالغين؛ الطيران والمبيت غير محددين. اقترح الطيران والمبيت والأنشطة والأسواق والمطاعم والتنقل؛ قارن سعر ذهاب وعودة مع حجز منفصل عند توفر دليل مناسب، وأظهر التكلفة الكاملة أو المجهول دون اختلاق توفر.'}}
];
export const calibrationRunIds=Object.freeze(cases.map(item=>item.runId));
export function calibrationCase(runId){
 const found=cases.find(item=>item.runId===runId);
 if(!found)return null;
 const {number,requestId,destination,startDate,endDate,zone,cities,children=0,mobility,basePlace,fixedAppointments,activityPreferences,scenario}=structuredClone(found);
 return {number,runId,requestId,caseId:runId.slice(0,-9),cities,scenario,
  input:{requestId,origin:'الرياض',originCountry:'السعودية',destination,startDate,endDate,
   travelers:{adults:2,children},planning:{zone,...(mobility?{mobility}:{}),...(basePlace?{basePlace}:{})},
   ...(fixedAppointments?{fixedAppointments}:{}),...(activityPreferences?{activityPreferences}:{}),consent:true}};
}
