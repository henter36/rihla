const {travelerScenario}=require('./general-traveler-fields.cjs');
const {fullDate,daysCount,daysBetween}=require('./format.cjs');

const {parseTime}=require('../trip-presentation.cjs');

function planning(form){
 const result={};
 if(form.basePlace?.trim())result.basePlace=form.basePlace.trim();
 if(form.appointmentZone?.trim())result.zone=form.appointmentZone.trim();
 if(form.travelModes?.length)result.mobility={kind:'prefer',modes:form.travelModes};
 for(const key of ['start','end'])if(form.selectedHours?.[key])result[key]=parseTime(form[key]);
 return result;
}
function preferences(form){
 const prefs={};
 if(form.partySelected&&form.children&&form.childAges?.length)prefs.childAges=form.childAges.slice(0,form.children);
 if(form.interests?.length)prefs.interests=form.interests;
 if(form.wholePace)prefs.maxDailyActivities=require('./new-trip-model.cjs').PACES.find(p=>p.value===form.wholePace)?.max;
 return prefs;
}
// Do not serialize the dated form's default fortnight or three-day duration.
function entry(destination=''){
 return {destination,startDate:'',lastDate:'',days:null,openDates:false};
}
function range(form,change){
 const {start,end}={start:form.startDate,end:form.lastDate,...change};
 const difference=daysBetween(start,end);
 const next={...form,startDate:start??'',lastDate:end??'',days:difference===null?null:difference+1};
 if(form.startDate&&form.lastDate&&difference===null)next.customize=true;
 return next;
}
function durationNotice(form){
 const hint=form.manual?.durationDays?null:form.durationHint;
 const length=form.durationDays||hint;
 if(!length||!form.startDate||!form.lastDate)return '';
 const difference=daysBetween(form.startDate,form.lastDate);
 if(difference===null||difference<0||difference+1===length)return '';
 if(!form.durationDays)return 'المدة حسب التواريخ المحددة · '+daysCount(difference+1)+' · ورد في النص '+daysCount(length)+'.';
 return 'المدة حسب التواريخ المحددة · '+daysCount(difference+1)+' بدلًا من '+daysCount(form.durationDays)+'. لتغيير المدة عدّل تاريخ السفر.';
}
function flexibleRequest(form,requestId){
 const destination=form.destination.trim();
 const scenario=travelerScenario(form);
 if(!destination&&!form.preferences?.trim())throw new Error('اكتب وجهة أو صف الرحلة التي تريدها.');
 if(destination.length>200||/\p{Cc}/u.test(destination)){
  throw new Error('اكتب الوجهة في سطر واحد حتى 200 حرف، وضع التفاصيل في «رغباتك وقيود الرحلة».');
 }
 const input={requestId};
 if(destination)input.destination=destination;
 if(form.partySelected)input.travelers={adults:form.adults,children:form.children};
 if(form.durationDays&&!(form.startDate&&form.lastDate))input.durationDays=form.durationDays;
 if(scenario)input.travelerScenario=scenario;
 if(form.origin?.trim())input.origin=form.origin.trim();
 if(input.origin&&form.originCountry?.trim())input.originCountry=form.originCountry.trim();
 const plan=planning(form),prefs=preferences(form);
 if(Object.keys(plan).length)input.planning=plan;
 if(Object.keys(prefs).length)input.activityPreferences=prefs;
 if(form.fixed?.length)input.fixedAppointments=form.fixed.map(({date,title,place,start,duration})=>({
  date,title:title.trim(),place:place.trim(),start:parseTime(start),duration:Number(duration)
 }));
 if(form.startDate)input.startDate=form.startDate;
 if(form.lastDate)input.endDate=form.lastDate;
 return input;
}
function needsPeriod(form){
 return Object.hasOwn(form,'lastDate')&&(!form.startDate||!form.lastDate);
}
function periodView(proposal){
 if(!proposal)return null;
 const {startDate,endDate,durationDays,reason}=proposal;
 const start=fullDate(startDate),end=fullDate(endDate);
 if(!start||!end||!Number.isInteger(durationDays)||durationDays<1||typeof reason!=='string'||!reason.trim())return null;
 return {label:start+' — '+end+' · '+daysCount(durationDays),reason};
}
module.exports={durationNotice,entry,range,flexibleRequest,needsPeriod,periodView};
