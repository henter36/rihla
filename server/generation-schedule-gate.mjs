// Recheck the allocated (or edited) visit, not just the preliminary research
// preview. A supported planning window is not proof of real availability.
import {minute} from './research-calendar.mjs';
function visitIssue(day,stop,record){
 if(!record||record.name!==stop.title||record.place!==stop.place)return 'GENERATION_VISIT_IDENTITY_MISMATCH';
 if(record.status!=='tentative_review_window'||record.issues?.length||record.sourceReview?.identityReviewRequired||record.sourceReview?.conflicts?.length||record.sourceReview?.excludedDates?.includes(day.date))return 'GENERATION_VISIT_EVIDENCE_CONFLICT';
 const window=record.planningWindows?.[day.date],lo=minute(window?.start),hi=minute(window?.end);
 if(!record.sourceReview?.eligibleDates?.includes(day.date)||lo===null||hi===null||hi<=lo)return 'GENERATION_VISIT_WINDOW_MISSING';
 if(record.planningWindowBasis==='fixed_session'){
  return stop.fixed===true&&stop.start===lo&&stop.start+stop.duration===hi?null:'GENERATION_FIXED_SESSION_CHANGED';
 }
 const entries=(record.fields??[]).filter(f=>f.field==='lastEntry'&&f.sourcePeriodYear===null).map(f=>minute(f.value));
 if(entries.some(cutoff=>cutoff===null||stop.start>cutoff))return 'GENERATION_VISIT_OUTSIDE_WINDOW';
 return stop.start>=lo&&stop.start+stop.duration<=hi?null:'GENERATION_VISIT_OUTSIDE_WINDOW';
}
export function generationScheduleGate(trip,records){
 const byId=new Map(records.map(c=>[c.id,c])),issues=[];
 let travelerSupplied=0,reviewed=0;
 for(const day of trip.days){
  for(const stop of day.activities){
   const record=byId.get(stop.id);
   // Only distinguish trusted private input from generated research;
   // a researched fixed session must still match its exact date/window.
   if(!record&&(stop.provenance==='user_added'||stop.id.startsWith('user-fixed-')||stop.bookingKey||stop.completed)){travelerSupplied++;continue;}
   const code=visitIssue(day,stop,record);
   if(code){issues.push({day:day.id,activityId:stop.id,code,blocking:true,message:'نافذة الزيارة أو هوية النشاط لا تطابق أدلة المسودة الحالية؛ يلزم تعديل الجدول أو استكمال التحقق.'});}
   else reviewed++;
  }
 }
 return {reviewed,travelerSupplied,issues,canReviewRoute:issues.length===0,availabilityConfirmed:false};
}
export function scheduleGateSummary(audit){
 return {reviewed:audit.reviewed,issues:audit.issues.length,travelerSupplied:audit.travelerSupplied};
}
