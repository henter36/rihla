// Trusted context is supplied by the owner-scoped server coordinator.
// A model's protectedActivityId is a claim, not proof of a booking.
// Keep this separate from the schedule diagnostics: no automatic repair.
const fail=()=>Object.assign(new Error('REFERENCE_PROTECTED_CONTEXT_REQUIRED'),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
function sameProtected(day,visit,expected){
 return day.date===expected.date&&day.zone===expected.zone&&visit.title===expected.title&&
  visit.place.name===expected.place&&visit.start===expected.start&&visit.durationMinutes===expected.durationMinutes;
}
function indexAppointments(ownedAppointments){
 if(!Array.isArray(ownedAppointments)){throw fail()}
 const expected=new Map();
 for(const appointment of ownedAppointments){
  if(appointment==null||typeof appointment.id!=='string'||!appointment.id||expected.has(appointment.id)){throw fail()}
  expected.set(appointment.id,appointment);
 }
 return expected;
}
function inspectProtectedDay(day,expected,seen){
 const issues=[];
 for(const visit of day.visits){
  if(visit.kind!=='protected'&&visit.protectedActivityId===null){continue}
  const id=visit.protectedActivityId,original=expected.get(id);
  if(visit.kind!=='protected'||!original||seen.has(id)||!sameProtected(day,visit,original)){
   issues.push({code:'PROTECTED_CONFLICT',dayId:day.id,subjectId:visit.id});
  }
  if(original){seen.add(id)}
 }
 return issues;
}
export function inspectReferenceProtected(plan,ownedAppointments){
 const expected=indexAppointments(ownedAppointments),seen=new Set();
 const issues=plan.days.flatMap(day=>inspectProtectedDay(day,expected,seen));
 for(const id of expected.keys()){
  if(!seen.has(id)){issues.push({code:'PROTECTED_MISSING',dayId:null,subjectId:id})}
 }
 return issues;
}
