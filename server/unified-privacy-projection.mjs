// Internal candidate only, not a complete account export. Input comes from
// the validated owner/attempt join. Do not copy provider text, evidence,
// prices, credentials or the raw saved envelope into the portable schedule.
const pick=(source,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(source,k)).map(k=>[k,source[k]]));
function scheduleDay(day){
 return {
  ...pick(day,['id','date','zone','start','end']),
  visits:day.visits.map(v=>pick(v,['id','kind','start','durationMinutes','protectedActivityId'])),
  legs:day.legs.map(l=>pick(l,['id','fromId','toId','mode','departAt','arriveAt','durationMinutes']))
 };
}
function projectSchedule(journey){
 if(Array.isArray(journey.days)){return {days:journey.days.map(day=>scheduleDay(day))}}
 return {
  days:journey.referencePlan.days.map(day=>scheduleDay(day)),
  travelSegments:journey.travelSegments.map(s=>pick(s,['id','role','fromStopId','toStopId','mode','departAt','arriveAt','protectedBookingId'])),
  stops:journey.stops.map(s=>pick(s,['id','zone','arrivalDate','departureDate'])),
  lodging:journey.lodging.map(l=>pick(l,['id','stopId','nights','chosenOptionId','selection'])),
  dayBindings:journey.dayBindings.map(b=>pick(b,['dayId','stopId','lodgingGroupId']))
 };
}
function flexibleSchedule(plan){
 return {
  suggestedDurationDays:plan.suggestedDurationDays,
  suggestedDates:plan.suggestedDates?pick(plan.suggestedDates,['startDate','endDate','source']):null,
  suggestedProgram:plan.suggestedProgram?projectSchedule(plan.suggestedProgram):null
 };
}
export function projectUnifiedPrivacyTrip(trip){
 const c=trip.context;
 const context={
  ...pick(c,['timingSource','selectedPlaceRefs','protectedBookingRefs','fixedAppointmentRefs']),
  preferences:pick(c.preferences,['pace','noCar','budget']),
  messages:c.messages.map(m=>({text:m.text})),
  party:{source:c.party.source,value:c.party.value?pick(c.party.value,['adults','children','ages']):null}
 };
 for(const key of ['origin','returnCity','destination']){
  context[key]=pick(c[key],['source','value']);
 }
 const timing={...pick(trip.timing,['startDate','endDate','durationDays','season']),
  window:trip.timing.window?pick(trip.timing.window,['startDate','endDate','source','label']):null};
 return structuredClone({id:trip.id,revision:trip.revision,kind:trip.kind,context,timing,
  schedule:trip.kind==='dated'?projectSchedule(trip.journey):flexibleSchedule(trip.plan)});
}
