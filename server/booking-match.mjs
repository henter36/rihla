// Match only within the stated day. Scores are deterministic evidence weights,
// not calibrated probabilities. Never mutate or confirm a booking here.
const normalize=value=>value.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const order=(a,b)=>a<b?-1:a>b?1:0;
function candidate(activity,service){
  if(activity.completed||activity.bookingKey||activity.id.startsWith('lodging-slot:'))return null;
  const sameTitle=normalize(activity.title)===normalize(service.title);
  const samePlace=normalize(activity.place)===normalize(service.place);
  if(!sameTitle||!samePlace)return null;
  const startDelta=Math.abs(activity.start-service.start);
  const endDelta=Math.abs(activity.start+activity.duration-service.start-service.duration);
  const overlap=activity.start<service.start+service.duration&&service.start<activity.start+activity.duration;
  if(!overlap&&startDelta>30)return null;
  const exactWindow=startDelta===0&&endDelta===0;
  const selectable=exactWindow&&activity.title===service.title&&activity.place===service.place;
  return {activityId:activity.id,title:activity.title,place:activity.place,start:activity.start,duration:activity.duration,confidence:exactWindow?1:0.75,selectable,reason:selectable?'exact_match':exactWindow?'identity_review':'time_conflict'};
}
export function matchBookingActivities(trip,service){
  const day=trip.days.find(d=>d.id===service.dayId);
  if(!day||day.activeResume||day.activities.some(a=>a.completed))return [];
  return day.activities.map(a=>candidate(a,service)).filter(Boolean).sort((a,b)=>b.confidence-a.confidence||order(a.activityId,b.activityId));
}

// Count only recorded, explicitly accepted links. The total required number
// of confirmations is not measured until an authoritative inbox exists.
export function bookingLinkProgress(history=[]){
  const latest=[...new Map(history.map(h=>[h.bookingKey,h])).values()];
  if(!latest.some(h=>typeof h.linkedActivity==='boolean'))return {done:null,total:null};
  return {done:latest.filter(h=>h.status==='confirmed'&&h.linkedActivity===true).length,total:null};
}
