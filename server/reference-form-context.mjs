// Internal form-to-reference context adapter, not an HTTP or provider
// authorization. The caller must establish owner and consent before use.
// No legacy candidate assembly, location selection, inference or dispatch.
import {normalizeGeneration} from './itinerary-planner.mjs';

export function referenceFormContext(raw,{now=Date.now()}={}){
 const input=normalizeGeneration(raw,{now});
 const {destination,startDate,endDate}=input.discoveryInput;
 const days=input.days.map(({date,zone,start,end,startPlace,endPlace,mode})=>
  ({date,zone,start,end,startPlace,endPlace,mode}));
 const ownedAppointments=input.days.flatMap(day=>day.activities.map(a=>({
  id:a.id,date:day.date,zone:day.zone,title:a.title,place:a.place,start:a.start,durationMinutes:a.duration
 })));
 // All facts come from validated traveler input; no provider claims or
 // credentials. The request id stays outside the model context.
 return {requestId:input.requestId,tripDays:days.length,ownedAppointments,
  modelInput:{destination,startDate,endDate,days,activityPreferences:input.preferences,
   destinationCity:input.metadata.destinationCity??null,
   destinationCountry:input.metadata.destinationCountry??null,
   travelers:input.metadata.travelers??null}};
}
