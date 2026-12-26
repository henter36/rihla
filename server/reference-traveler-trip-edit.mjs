// Modify one explicit local activity window only. Keep all other data and
// timings unchanged. No assumption about missing neighbouring times.
import {projectTravelerAnswer} from './reference-traveler-answer-projection.mjs';
import {fail,jsonHash} from './reference-general-rehearsal-record.mjs';
import {localInstant} from './research-transport.mjs';
import {deriveTravelerOptionEdit,isOptionEdit} from './reference-traveler-option-edit.mjs';
const invalid=()=>fail('REFERENCE_EDIT_INVALID');
const conflict=()=>fail('REFERENCE_EDIT_WINDOW_CONFLICT');
const normalize=v=>typeof v==='string'?v.normalize('NFKC').trim().toLowerCase():null;
const equal=(a,b)=>Boolean(normalize(a)&&normalize(a)===normalize(b));
const minute=v=>typeof v==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)?Number(v.slice(0,2))*60+Number(v.slice(3)):null;
const stamp=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function target(projected,id){
 const matches=projected.view.days.flatMap((day,i)=>day.schedule.map((entry,j)=>({day,entry,i,j})).filter(item=>item.entry.id===id));
 if(matches.length!==1||matches[0].entry.kind!=='activity')throw invalid();
 return matches[0];
}
function isProtected(day,entry,context,start){
 return (context.ownedAppointments??[]).some(a=>a.date===day.date&&
  (equal(a.title,entry.title)||(equal(a.place,entry.place?.name)&&a.start===start)));
}
function neighbourBounds(day,j,start,end){
 const before=day.schedule[j-1],after=day.schedule[j+1];
 if(before&&(minute(before.end)===null||minute(before.end)>start))throw conflict();
 if(after&&(minute(after.start)===null||minute(after.start)<end))throw conflict();
}
function instant(v){
 return typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
}
function travelConflict(projected,day,start,end,context){
 let a,b;
 try{a=Date.parse(localInstant(day.date,start,day.zone));b=Date.parse(localInstant(day.date,end,day.zone))}catch{throw conflict()}
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a)throw conflict();
 const arrivals=context.travelerScenario?.arrival,departures=context.travelerScenario?.departure;
 if(arrivals&&a<Date.parse(arrivals.earliest)||departures&&b>Date.parse(departures.latest))throw conflict();
 const segments=[projected.view.outbound,...projected.view.intercity,projected.view.return];
 for(const segment of segments){
  const p=instant(segment?.selectedOption?.departure),q=instant(segment?.selectedOption?.arrival);
  if(p!==null&&q!==null&&a<q&&b>p)throw conflict();
 }
}
function newFindings(before,after){
 const existing=new Set(before.map(f=>jsonHash(f)));
 return after.some(f=>!existing.has(jsonHash(f)));
}
export function deriveTravelerAnswerEdit(projected,context,command){
 if(isOptionEdit(command))return deriveTravelerOptionEdit(projected,context,command);
 const {day,entry,i,j}=target(projected,command.activityId);
 const start=minute(entry.start),end=minute(entry.end),next=command.proposedStart;
 if(isProtected(day,entry,context,start))throw fail('REFERENCE_EDIT_PROTECTED');
 if(start===null||end===null||end<=start||!Number.isSafeInteger(next)||next===start||next<0||next+end-start>=1440)throw invalid();
 if(day.date===null||day.zone===null)throw conflict();
 const nextEnd=next+end-start;
 neighbourBounds(day,j,next,nextEnd);
 travelConflict(projected,day,next,nextEnd,context);
 const answer=structuredClone(projected.original);
 Object.assign(answer.days[i].schedule[j],{start:stamp(next),end:stamp(nextEnd)});
 const changed=projectTravelerAnswer(answer,context,projected.selections);
 if(newFindings(projected.review.conflicts,changed.review.conflicts)||
  newFindings(projected.review.unresolved,changed.review.unresolved.filter(f=>f.code.startsWith('APPOINTMENT_'))))throw conflict();
 return {changed,previousStart:start};
}
export function travelerAnswerEditChoices(projected,context){
 const choices=[];
 for(const day of projected.view.days)for(const entry of day.schedule){
  if(entry.kind!=='activity'||minute(entry.start)===null)continue;
  for(const delta of [-15,15]){
   const proposedStart=minute(entry.start)+delta;
   try{deriveTravelerAnswerEdit(projected,context,{activityId:entry.id,proposedStart});choices.push({id:entry.id,delta,start:stamp(proposedStart),proposedStart})}
   catch{/* unknown/conflicting edits are not proposed */}
  }
 }
 return choices;
}
