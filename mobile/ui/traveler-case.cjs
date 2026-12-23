// The local launcher supplies the public case separately from health and
// authentication. Never take a selection, transport or credential from a URL.
const {sameJson}=require('./program-refresh.cjs');
const {clock,fullDate}=require('./format.cjs');
const {PILOT_INPUT_ERROR}=require('./whole-source.cjs');
const runs=['MAD-SEV-CAL-04-20270122','CPT-CAL-05-20270215','PAR-CAL-06-20270202',
 'TYO-CAL-07-20270318','IST-CAL-08-20270205'];
const modes={walk:'مشي',car:'سيارة',rail:'قطار',transit:'نقل عام'};
const modeChoices=Object.entries(modes).map(([value,label])=>({value,label}));
const recordedRun=id=>id===runs[0]||id===runs[1]||id===runs[2]||id===runs[3];
function validateBinding(item,mode){
 const index=runs.indexOf(item?.runId);
 const digit=String(index+4);
 const id='xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replaceAll('x',digit);
 const recorded=recordedRun(item?.runId)&&mode==='rehearsal'&&item?.mode==='recorded';
 if(index<0||!['live','rehearsal'].includes(mode)||(!recorded&&item.mode!==mode)||
    item.input?.requestId!==id||!item.input?.planning?.zone||!item.scenario?.preferences){
  throw new Error('Unexpected traveler session');
 }
 return item;
}
function travelFields({scenario}){
 const fields=[];
 for(const [key,name] of [['arrival','الوصول'],['departure','المغادرة']]){
  const window=scenario[key];
  if(!window)continue;
  const date=fullDate(window.earliest.slice(0,10)),range=window.earliest!==window.latest;
  fields.push({key,label:name+' · '+date+(range?' · من':''),value:window.earliest.slice(11,16)});
  if(range)fields.push({key:key+'End',label:name+' · إلى',value:window.latest.slice(11,16)});
 }
 return fields;
}
function travelProblem(form,item){
 if(!item)return null;
 for(const {key,label,value} of travelFields(item)){
  if(form[key]!==value)return 'راجع وقت '+label+'، المطلوب '+value+' بالتوقيت المحلي.';
 }
 const amount=item.scenario.totalBudget?.amount;
 if(amount&&Number(String(form.budget).replaceAll(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)))!==amount)return 'راجع ميزانية الرحلة كاملة، المطلوب '+amount+' ريال.';
 return null;
}
function caseLabel(item){
 const {input,scenario}=item;
 const fixed=input.fixedAppointments?.[0];
 const times=travelFields(item).map(f=>f.label+' '+f.value);
 const interests=require('./new-trip-model.cjs').INTERESTS;
 const extras=[input.planning.mobility?.modes.map(v=>modes[v]).join(' و'),
  input.activityPreferences?.interests.map(v=>interests.find(o=>v===o.value)?.label).join('، '),
  scenario.returnArrivalDate&&'الوصول إلى الرياض '+fullDate(scenario.returnArrivalDate),
  scenario.totalBudget&&'الميزانية '+scenario.totalBudget.amount+' ريال',
  input.planning.basePlace,fixed&&[fixed.title,fixed.place,fullDate(fixed.date),clock(fixed.start),fixed.duration+' دقيقة'].join(' · ')];
 return [input.origin+' ← '+input.destination,fullDate(input.startDate)+' – '+fullDate(input.endDate),
  input.travelers.children?'بالغان وطفل عمره 3 سنوات':'بالغان',...times,...extras,scenario.preferences].filter(Boolean).join(' · ');
}
function normalizeChoices(actual,expected){
 if(!Array.isArray(actual)||!Array.isArray(expected)||new Set(actual).size!==actual.length||
    actual.length!==expected.length||!expected.every(v=>actual.includes(v)))return actual;
 return [...expected];
}
function normalizeRequest(body,expected){
 const request={...body,planning:{...body.planning},originCountry:body.originCountry??expected.originCountry};
 if(!request.planning.zone)request.planning.zone=expected.planning.zone;
 const mobility=request.planning.mobility;
 if(mobility)request.planning.mobility={...mobility,modes:normalizeChoices(mobility.modes,expected.planning.mobility?.modes)};
 if(!expected.fixedAppointments&&sameJson(request.fixedAppointments,[]))delete request.fixedAppointments;
 const prefs=request.activityPreferences;
 if(!expected.activityPreferences&&sameJson(prefs,{interests:[]}))delete request.activityPreferences;
 else if(prefs)request.activityPreferences={...prefs,interests:normalizeChoices(prefs.interests,expected.activityPreferences?.interests)};
 return request;
}
function prepareCase(body,item){
 const request=normalizeRequest(body,item.input);
 if(!sameJson(request,item.input))throw Object.assign(new Error(caseLabel(item)),{code:PILOT_INPUT_ERROR});
 return request;
}
// Explain a mismatch before recording an attempt. The final check at dispatch
// is independent of these form hints.
function caseProblem(form,item,body){
 const issue=travelProblem(form,item);
 if(issue)return issue;
 const expected=item.input;
 const actual=normalizeRequest(body,expected);
 const fields=[
  ['destination','الوجهة'],['origin','مدينة المغادرة'],['startDate','تاريخ البداية'],
  ['endDate','تاريخ النهاية'],['travelers','عدد المسافرين'],
  ['fixedAppointments','اسم الموعد المحمي ومكانه ويومه ووقته ومدته ضمن التفاصيل الإضافية'],
  ['planning','المبيت ووسائل التنقل وتوقيت الموعد ضمن التفاصيل الإضافية'],
  ['activityPreferences','الاهتمامات وأعمار الأطفال ضمن بيانات الرحلة']
 ];
 const mismatch=fields.find(([key])=>!sameJson(actual[key],expected[key]));
 if(mismatch)return 'راجع '+mismatch[1]+' لتطابق بيانات الرحلة المعروضة.';
 return sameJson(actual,expected)?null:'راجع تفاصيل الرحلة المعروضة قبل الإرسال.';
}
module.exports={recordedRun,caseProblem,validateBinding,travelFields,travelProblem,caseLabel,modeChoices,prepareCase};
