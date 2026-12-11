// Public reference benchmark; neither a traveler request nor self-evaluation.
import {referencePlanTaskDefinition} from './reference-plan-task-definition.mjs';
import {referencePlanBudget,REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {readReferencePlanFixtureResult} from './reference-plan-task-result.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {researchDiagnostics} from './providers.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';

export function madridReferenceCase(){
 return {caseId:'MAD22-REFERENCE-01',days:1,expectedDates:['2026-12-22'],ownedAppointments:[],
  input:{request:'أعد برنامج يوم كامل في مدريد يوم 22 ديسمبر 2026 لشخصين بالغين. نفضل الثقافة والتجارب المحلية المتنوعة، ونرغب في ثلاثة أنشطة مناسبة دون حجز أو دفع. لا نحتاج اقتراح فندق. ابدأ من وسط مدريد الساعة 09:00 وأنهِ اليوم الساعة 19:00. اختر وسائل التنقل المناسبة.'}};
}
export function referencePilotPlan(env=process.env){
 const {task,strategy,version,fingerprint}=referencePlanTaskDefinition(),sample=madridReferenceCase();
 return {caseId:sample.caseId,task,strategy,version,fingerprint,model:env.RIHLA_PLAN_MODEL??null,
  settings:{...referencePlanBudget(sample.days),timeoutMs:REFERENCE_PILOT_TIMEOUT_MS},expectedDates:sample.expectedDates,networkExecuted:false};
}
function planMetrics(result,sample){
 if(result.result==='needs_input'){return {result:'needs_input',questionCount:1,plannedDates:[],scheduledVisits:0,preliminaryOptions:0,issues:[],expectedDatesMatched:false}}
 const plannedDates=result.days.map(d=>d.date);
 return {result:'plan',questionCount:0,plannedDates,scheduledVisits:result.days.reduce((n,d)=>n+d.visits.length,0),
  preliminaryOptions:result.days.reduce((n,d)=>n+d.preliminaryOptions.length,0),
  expectedDatesMatched:JSON.stringify(plannedDates)===JSON.stringify(sample.expectedDates),
  issues:[...inspectReferenceSchedule(result),...inspectReferenceProtected(result,sample.ownedAppointments)]};
}
export function referencePilotReport(response,{env=process.env,elapsedMs,sample=madridReferenceCase()}={}){
 const raw=response.raw,model=env.RIHLA_PLAN_MODEL??null;
 const diagnostics=researchDiagnostics(raw),usage=reportedOpenAIUsage(raw,model?openAIRate(env,model):null,'discovery');
 const base={caseId:sample.caseId,identity:response.identity,requestedModel:model,
  reportedModel:typeof raw?.model==='string'?raw.model:null,
  elapsedMs,settings:{...referencePlanBudget(sample.days),timeoutMs:REFERENCE_PILOT_TIMEOUT_MS},diagnostics,usage,costBasis:'estimated_from_reported_usage_not_invoice',
  independentReview:'pending'};
 let result;
 try{result=readReferencePlanFixtureResult(response)}catch(error){
  return {...base,result:'unreadable',errorCode:error.code??'REFERENCE_RESPONSE_INVALID',plan:null};
 }
 // Preserve public-case structured claims for independent review. They are
 // NOT verified facts; no raw provider journal or keys are returned.
 const normalized=normalizeReferenceEndpoints(result);
 return {...base,...planMetrics(normalized.plan,sample),plan:result,
  endpointNormalization:{changes:normalized.changes,issuesBefore:inspectReferenceSchedule(result)}};
}
