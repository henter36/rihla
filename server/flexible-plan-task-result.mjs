// Offline projection of a versioned model result into the proposed #598
// outcome. The caller supplies the trusted request and tool observations
// from this same invocation, never observations provided by the model.
// Matching a quotation is not proof of the claim, publisher authority,
// availability or current booking status. No provider calls or persistence.
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {inspectUnifiedRequest,inspectUnifiedFlexibleOutcome,inspectUnifiedSuggestedPlan} from './unified-trip-diagnostics.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';

const fail=code=>Object.assign(new Error(code),{code});
const nonblank=x=>typeof x==='string'&&x.trim().length>0;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
function safeUrl(value){
 if(typeof value!=='string'||!value.startsWith('https://')){return false}
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password}catch{return false}
}
function catalog(rows){
 if(!Array.isArray(rows)){throw fail('FLEXIBLE_TOOL_OBSERVATIONS_INVALID')}
 const ids=new Set();
 for(const row of rows){
  if(row==null||!nonblank(row.id)||!safeUrl(row.url)||!stamp(row.retrievedAt)||
   !(row.title===null||nonblank(row.title))||!nonblank(row.text)||ids.has(row.id)){
   throw fail('FLEXIBLE_TOOL_OBSERVATIONS_INVALID');
  }
  ids.add(row.id);
 }
 return rows;
}
function projectExperiences(experiences,observations){
 const sources=new Map(),unmatched=[];
 const projected=experiences.map(({title,stopId,reason,citations},index)=>{
  const ids=new Set();
  for(const citation of citations){
   const matches=nonblank(citation.quote)?observations.filter(row=>row.url===citation.url&&row.text.includes(citation.quote)):[];
   if(!matches.length){unmatched.push(index)}
   for(const row of matches){
    ids.add(row.id);
    sources.set(row.id,{id:row.id,url:row.url,title:row.title,retrievedAt:row.retrievedAt});
   }
  }
  if(!citations.length){unmatched.push(index)}
  return {title,stopId,reason,sourceIds:[...ids]};
 });
 return {experiences:projected,sources:[...sources.values()],unmatched:[...new Set(unmatched)]};
}
function checkPlan(plan){
 if(!plan.stops.length||!plan.stops.every(s=>nonblank(s.id)&&nonblank(s.city)&&nonblank(s.reason)&&
  (s.suggestedNights===null||s.suggestedNights>=0))||
  (plan.suggestedDurationDays!==null&&plan.suggestedDurationDays<1)||
  (plan.suggestedPeriod!==null&&!nonblank(plan.suggestedPeriod))||
  !plan.experiences.every(e=>nonblank(e.title)&&nonblank(e.stopId)&&nonblank(e.reason))||
  ![...plan.unknownCosts,...plan.constraints].every(value=>nonblank(value))){
  throw fail('FLEXIBLE_MODEL_PLAN_INVALID');
 }
 const cost=plan.estimatedCost;
 if(cost!==null&&(cost.min<0||cost.max<cost.min||! /^[A-Z]{3}$/.test(cost.currency)||!nonblank(cost.basis))){
  throw fail('FLEXIBLE_MODEL_PLAN_INVALID');
 }
}
function projectDailyProgram(raw,request,uncertainties){
 if(raw===null){return null}
 // This offline slice has no independent observation of protected schedules.
 // Preserve the date proposal, not an unverified claim of a usable day.
 if(request.context.protectedBookingRefs.length||request.context.fixedAppointmentRefs.length){
  uncertainties.push('البرنامج اليومي غير متاح قبل مراجعة المواعيد والحجوزات المحمية.');
  return null;
 }
 if(raw.days.some(day=>day.visits.some(v=>v.kind==='protected'||v.protectedActivityId!==null))){
  throw fail('FLEXIBLE_MODEL_PLAN_INVALID');
 }
 const {plan}=projectUnverifiedReferenceDraft({result:'plan',days:raw.days});
 const unknown={basis:'unknown',verification:'unchecked',sourceIds:[],checkedAt:null};
 const days=plan.days.map(day=>({...day,legs:day.legs.map(leg=>({...leg,cost:null,costEvidence:unknown,alternatives:[]}))}));
 const diagnostics=inspectReferenceSchedule({days});
 const issues=[...plan.issues,...diagnostics.map(x=>({dayId:x.dayId,activityId:x.subjectId,code:x.code,
  note:'يتطلب هذا الجزء مراجعة النموذج قبل التنفيذ.',requiresTravelerInput:false}))];
 return {...plan,version:2,days,issues};
}
function projectSuggestedPlan(outcome,request){
 const plan=outcome.plan;
 if(!nonblank(plan.suggestedDates.reason)){throw fail('FLEXIBLE_MODEL_PLAN_INVALID')}
 plan.suggestedDates={...plan.suggestedDates,source:'suggestion'};
 plan.suggestedProgram=projectDailyProgram(plan.suggestedProgram,request,outcome.uncertainties);
 if(plan.suggestedProgram===null){outcome.uncertainties.push('لم يكتمل البرنامج اليومي للتواريخ المقترحة.')}
 else{outcome.uncertainties.push('برنامج يومي مشروط؛ لا يتضمن إثباتًا للوصول والعودة أو المبيت أو أسعار النقل.')}
 if(inspectUnifiedSuggestedPlan(plan,request).length){throw fail('FLEXIBLE_MODEL_PLAN_INVALID')}
}
export function projectFlexibleModelFixture({response,request,draftId,revision,observations=[],taskVersion=1}){
 if(request?.intent!=='plan'||!uuid(request.requestId)||!uuid(draftId)||
  !Number.isSafeInteger(revision)||revision<1||
  (request.draftId!==null&&request.draftId!==draftId)||
  (request.timing.startDate!==null&&request.timing.endDate!==null)||
  inspectUnifiedRequest(request).length){throw fail('FLEXIBLE_REQUEST_REVIEW_REQUIRED')}
 const result=readVersionedPlanTaskValue(response,flexiblePlanTaskDefinition(taskVersion));
 if(!result.uncertainties.every(value=>nonblank(value))){throw fail('FLEXIBLE_MODEL_PLAN_INVALID')}
 const base={requestId:request.requestId,draftId,tripId:request.tripId,revision,
  uncertainties:[...result.uncertainties],bookingExecuted:false};
 if(result.result==='needs_input'){
  const q=result.question;
  if(result.plan!==null||q===null||![q.field,q.question,q.reason].every(value=>nonblank(value))){
   throw fail('FLEXIBLE_MODEL_PLAN_INVALID');
  }
  return {kind:'clarification',...base,readiness:'not_ready',sources:[],questions:[q]};
 }
 if(result.plan===null||result.question!==null){throw fail('FLEXIBLE_MODEL_PLAN_INVALID')}
 checkPlan(result.plan);
 const evidence=projectExperiences(result.plan.experiences,catalog(observations));
 const outcome={kind:'flexible',...base,readiness:'conditional',sources:evidence.sources,
  plan:{...result.plan,experiences:evidence.experiences}};
 // Preserve proposed experiences even if no retrieved quotation matches.
 // Source references mean retrieval/quotation association only.
 if(evidence.unmatched.length){outcome.uncertainties.push('بعض التجارب المقترحة لم يُطابق استشهادها مصدرًا مسترجعًا؛ تحتاج مراجعة.')}
 outcome.uncertainties.push('الخطة تقديرية؛ لا تثبت الاستشهادات صحة الادعاءات أو الإتاحة.');
 if(inspectUnifiedFlexibleOutcome(outcome).length){throw fail('FLEXIBLE_MODEL_PLAN_INVALID')}
 if(taskVersion===2){projectSuggestedPlan(outcome,request)}
 return outcome;
}
