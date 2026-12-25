// One local-clock adjustment at a time. Replay host only, never plan a new route.
import {projectTravelerAnswer} from '../../server/reference-traveler-answer-projection.mjs';

function minutes(value){
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return null;
 return Number(value.slice(0,2))*60+Number(value.slice(3));
}
const stamp=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function adjusted(result,context,i,j,delta){
 const day=result.view.days[i],entry=day.schedule[j];
 const start=minutes(entry.start),end=minutes(entry.end);
 if(start===null||end===null||end<=start||start+delta<0||end+delta>=1440)return null;
 const before=day.schedule[j-1],after=day.schedule[j+1];
 if(before&&(minutes(before.end)===null||minutes(before.end)>start+delta))return null;
 if(after&&(minutes(after.start)===null||minutes(after.start)<end+delta))return null;
 const answer=structuredClone(result.original);
 Object.assign(answer.days[i].schedule[j],{start:stamp(start+delta),end:stamp(end+delta)});
 const projected=projectTravelerAnswer(answer,context);
 if(projected.review.conflicts.length||projected.review.unresolved.some(f=>f.code.startsWith('APPOINTMENT_')))return null;
 return projected;
}
export function adjustments(result,context){
 const choices=[];
 result.view.days.forEach((day,i)=>day.schedule.forEach((entry,j)=>{
  if(entry.kind!=='activity')return;
  for(const delta of [-15,15]){
   const next=adjusted(result,context,i,j,delta);
   if(next)choices.push({id:entry.id,delta,start:next.view.days[i].schedule[j].start});
  }
 }));
 return choices;
}
export function applyAdjustment(result,context,change){
 const i=result.view.days.findIndex(day=>day.schedule.some(e=>e.id===change.activityId));
 const j=result.view.days[i]?.schedule.findIndex(e=>e.id===change.activityId);
 if(i<0||result.view.days[i].schedule[j].kind!=='activity'||![-15,15].includes(change.delta))throw new Error('Invalid change');
 const next=adjusted(result,context,i,j,change.delta);
 if(!next)throw new Error('Protected or conflicting change');
 return next;
}
