// First offline projection into a reference draft. The input has passed the
// versioned response shape check. Until trusted evidence adapters are wired,
// every claim remains unchecked. Never persist raw model quotations or
// invent source retrieval times. This is not the public contract or approval.
import {projectReferenceFact} from './reference-fact-projection.mjs';

const fact=claim=>projectReferenceFact({basis:claim.basis});
function place(value){
 return {...value,identity:fact(value.identity),location:fact(value.location)};
}
function visit(value){
 return {...value,place:place(value.place),duration:fact(value.duration),
  dateEvidence:fact(value.dateEvidence),hours:fact(value.hours),
  openingStart:null,openingEnd:null,price:null,priceEvidence:fact(value.priceEvidence),
  availability:'unknown',availabilityEvidence:fact(value.availabilityEvidence),
  summary:value.summary===null?null:{text:value.summary.text,fact:fact(value.summary.fact)},
  readiness:'conditional'};
}
function option(value){
 return {...value,place:place(value.place),dateEvidence:fact(value.dateEvidence)};
}
function preliminaryEvent(day,value){
 return {id:value.id,title:value.title,place:place(value.place),intendedDate:day.date,
  proposedStart:value.start,dateEvidence:fact(value.dateEvidence),reason:'تاريخ الفعالية يحتاج تحققًا'};
}
function dayDraft(day,issues,retainEvents){
 const uncertain=retainEvents?[]:day.visits.filter(v=>v.kind==='event');
 const excluded=new Set(uncertain.map(v=>v.id));
 for(const v of uncertain){
  issues.push({dayId:day.id,activityId:v.id,code:'EVENT_DATE_UNVERIFIED',
   note:'الفعالية خيار مبدئي حتى يؤيد المصدر موعدها',requiresTravelerInput:false});
 }
 const retainedLegs=day.legs.filter(l=>!excluded.has(l.fromId)&&!excluded.has(l.toId));
 if(retainedLegs.length!==day.legs.length){
  issues.push({dayId:day.id,activityId:null,code:'LEG_REVIEW_REQUIRED',
   note:'تحتاج الانتقالات المرتبطة بالفعالية إلى مراجعة النموذج',requiresTravelerInput:false});
 }
 return {...day,startPlace:place(day.startPlace),endPlace:place(day.endPlace),
  visits:day.visits.filter(v=>!excluded.has(v.id)).map(v=>visit(v)),
  legs:retainedLegs.map(l=>({...l,duration:fact(l.duration)})),
  preliminaryOptions:[...day.preliminaryOptions.map(o=>option(o)),...uncertain.map(v=>preliminaryEvent(day,v))]};
}
export function projectUnverifiedReferenceDraft(result,{retainEvents=false}={}){
 if(result.result==='needs_input'){
  return {status:'needs_input',question:result.question.question,reason:result.question.reason};
 }
 const issues=[];
 const days=result.days.map(day=>dayDraft(day,issues,retainEvents));
 // The reference draft remains conditional even when all structural fields
 // are present. Model ordering is retained; missing legs are not invented.
 return {status:'reference_draft',plan:{version:1,strategy:'reference_model',
  days,sources:[],readiness:'conditional',issues}};
}
