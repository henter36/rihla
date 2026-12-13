// Offline projection of a versioned model result into the proposed #598
// outcome. The caller supplies the trusted request and tool observations
// from this same invocation, never observations provided by the model.
// Matching a quotation is not proof of the claim, publisher authority,
// availability or current booking status. No provider calls or persistence.
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {inspectUnifiedRequest,inspectUnifiedFlexibleOutcome} from './unified-trip-diagnostics.mjs';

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
export function projectFlexibleModelFixture({response,request,draftId,revision,observations=[]}){
 if(request?.intent!=='plan'||!uuid(request.requestId)||!uuid(draftId)||
  !Number.isSafeInteger(revision)||revision<1||
  (request.draftId!==null&&request.draftId!==draftId)||
  (request.timing.startDate!==null&&request.timing.endDate!==null)||
  inspectUnifiedRequest(request).length){throw fail('FLEXIBLE_REQUEST_REVIEW_REQUIRED')}
 const result=readVersionedPlanTaskValue(response,flexiblePlanTaskDefinition());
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
 return outcome;
}
