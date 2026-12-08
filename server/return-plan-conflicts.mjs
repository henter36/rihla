// #383: compare a return preview interval against the unchanged trip.
import {localInstant} from './research-transport.mjs';
const protectedActivity=a=>Boolean(a.fixed||a.bookingKey||a.completed);
function nextDate(date){
 return new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
}
function boundary(day,minute){
 if(minute===1440)return Date.parse(localInstant(nextDate(day.date),0,day.zone));
 return Date.parse(localInstant(day.date,minute,day.zone));
}
// A caller must treat an invalid or ambiguous local schedule as unavailable,
// not as evidence that there are no conflicts. End is the full occupied
// interval (flight departure or ground arrival), not just route duration.
export function returnPlanConflicts(trip,{leaveAt,occupiedUntil}){
 const start=Date.parse(leaveAt),end=Date.parse(occupiedUntil);
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)throw new Error('RETURN_INTERVAL_INVALID');
 const conflicts=[];
 for(const day of trip.days){
  for(const a of day.activities){
   const begin=boundary(day,a.start),finish=boundary(day,a.start+a.duration);
   if(finish<=begin)throw new Error('RETURN_ACTIVITY_INTERVAL_INVALID');
   if(begin<end&&finish>start&&end>start){
    conflicts.push({activityId:a.id,title:a.title,protected:protectedActivity(a),reason:'يتداخل مع وقت الانتقال والعودة المقترح'});
   }
  }
 }
 return conflicts;
}
