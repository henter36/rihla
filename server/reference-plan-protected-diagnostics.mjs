// Trusted context is supplied by the owner-scoped server coordinator.
// A model's protectedActivityId is a claim, not proof of a booking.
// Keep this separate from the schedule diagnostics: no automatic repair.
const fail=()=>Object.assign(new Error('REFERENCE_PROTECTED_CONTEXT_REQUIRED'),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
function sameProtected(day,visit,expected){
 return day.date===expected.date&&day.zone===expected.zone&&visit.title===expected.title&&
  visit.place.name===expected.place&&visit.start===expected.start&&visit.durationMinutes===expected.durationMinutes;
}
export function inspectReferenceProtected(plan,ownedAppointments){
 if(!Array.isArray(ownedAppointments)){throw fail()}
 const expected=new Map();
 for(const appointment of ownedAppointments){
  if(typeof appointment?.id!=='string'||!appointment.id||expected.has(appointment.id)){throw fail()}
  expected.set(appointment.id,appointment);
 }
 const seen=new Set(),issues=[];
 for(const day of plan.days){
  for(const visit of day.visits){
   if(visit.kind!=='protected'&&visit.protectedActivityId===null){continue}
   const id=visit.protectedActivityId,original=expected.get(id);
   if(visit.kind!=='protected'||!original||seen.has(id)||!sameProtected(day,visit,original)){
    issues.push({code:'PROTECTED_CONFLICT',dayId:day.id,subjectId:visit.id});
   }
   if(original){seen.add(id)}
  }
 }
 for(const id of expected.keys()){
  if(!seen.has(id)){issues.push({code:'PROTECTED_MISSING',dayId:null,subjectId:id})}
 }
 return issues;
}
