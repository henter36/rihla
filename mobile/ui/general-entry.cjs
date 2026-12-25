const {travelerScenario}=require('./general-traveler-fields.cjs');
const {daysBetween}=require('./format.cjs');

// Do not serialize the dated form's default fortnight or three-day duration.
function entry(destination=''){
 return {destination,startDate:'',lastDate:'',days:null,openDates:false};
}
function range(form,change){
 const {start,end}={start:form.startDate,end:form.lastDate,...change};
 const difference=daysBetween(start,end);
 return {...form,startDate:start??'',lastDate:end??'',days:difference===null?null:difference+1};
}
function flexibleRequest(form,requestId){
 const destination=form.destination.trim();
 const scenario=travelerScenario(form);
 if(!destination&&!scenario?.preferences)throw new Error('اكتب وجهة أو صف الرحلة التي تريدها.');
 const input={requestId,travelers:{adults:form.adults,children:form.children}};
 if(destination)input.destination=destination;
 if(scenario)input.travelerScenario=scenario;
 if(form.origin?.trim())input.origin=form.origin.trim();
 if(form.basePlace?.trim())input.planning={basePlace:form.basePlace.trim()};
 if(form.children&&form.childAges?.length)input.activityPreferences={childAges:form.childAges.slice(0,form.children)};
 if(form.startDate)input.startDate=form.startDate;
 if(form.lastDate)input.endDate=form.lastDate;
 return input;
}
function needsPeriod(form){
 return Object.hasOwn(form,'lastDate')&&(!form.startDate||!form.lastDate);
}
module.exports={entry,range,flexibleRequest,needsPeriod};
