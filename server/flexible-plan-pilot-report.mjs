// Offline preparation for the next, separately authorized public v28 pilot.
// Fixed synthetic request; no transport, usage reservation, HTTP or persistence.
// The existing live Madrid day pilot's authorization is not extended here.
import {readFileSync} from 'node:fs';
import {flexiblePlanTaskDefinition} from './flexible-plan-task-definition.mjs';
import {approvedFlexibleFixtureContext} from './flexible-plan-journey-fixture.mjs';
import {projectFlexibleModelFixture} from './flexible-plan-task-result.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {referencePlanBudget,REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';
import {dailyLimit} from './provider-usage.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';
import {researchDiagnostics} from './providers.mjs';

function publicCase(){
 const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-v28-suggested-trip.json',import.meta.url),'utf8'));
 return {caseId:'V28-FLEX-PUBLIC-01',request:sample.request,draftId:sample.draftReady.outcome.draftId};
}
function identity(){
 const {task,strategy,version,fingerprint}=flexiblePlanTaskDefinition(2);
 return {task,strategy,version,fingerprint};
}
export function flexiblePilotPlan(env=process.env){
 const sample=publicCase(),request=sample.request;
 const model=env.RIHLA_PLAN_MODEL?.trim()||null;
 const modelInput=approvedFlexibleFixtureContext(request,()=>({request,selectedPlaces:[],protectedBookings:[],fixedAppointments:[]}));
 const attemptLimit=dailyLimit('openai',env);
 const ratesConfigured=model!==null&&openAIRate(env,model)!==null;
 return {caseId:sample.caseId,identity:identity(),model,modelInput,
  settings:{...referencePlanBudget(request.timing.durationDays),timeoutMs:REFERENCE_PILOT_TIMEOUT_MS},
  configuration:{apiKeyConfigured:typeof env.OPENAI_API_KEY==='string'&&env.OPENAI_API_KEY.trim().length>0,
   modelConfigured:model!==null,dailyAttemptLimit:attemptLimit,ratesConfigured},
  costBasis:'attempt_limit_is_not_financial_cap',executionApproval:'required',networkExecuted:false,
  dispatchEnabled:false};
}
function proposalMetrics(outcome){
 if(outcome.kind==='clarification')return {result:'needs_input',questionCount:outcome.questions.length,
  suggestedDates:null,days:0,visits:0,estimatedGroupCost:null};
 const plan=outcome.plan,days=plan.suggestedProgram?.days??[];
 return {result:'plan',questionCount:0,suggestedDates:plan.suggestedDates,days:days.length,
  visits:days.reduce((n,d)=>n+d.visits.length,0),estimatedGroupCost:plan.estimatedCost};
}
export function flexiblePilotReport(response,{env=process.env,elapsedMs=null}={}){
 const sample=publicCase(),raw=response?.raw,model=env.RIHLA_PLAN_MODEL?.trim()||null;
 const diagnostics=researchDiagnostics(raw);
 const usage=reportedOpenAIUsage(raw,model?openAIRate(env,model):null,'discovery');
 const base={caseId:sample.caseId,identity:identity(),requestedModel:model,
  reportedModel:typeof raw?.model==='string'?raw.model:null,elapsedMs,diagnostics,usage,
  costBasis:'estimated_from_reported_usage_not_invoice',independentReview:'pending',
  evidenceStatus:'unverified',bookingExecuted:false};
 let outcome,modelClaims;
 try{
  outcome=projectFlexibleModelFixture({response,request:sample.request,draftId:sample.draftId,
   revision:1,observations:[],taskVersion:2});
  // Retain only the validated structured public-case claims for independent
  // source review. Never copy the provider envelope, journal or credentials.
  modelClaims=readVersionedPlanTaskValue(response,flexiblePlanTaskDefinition(2));
 }catch(error){
  return {...base,result:'unreadable',errorCode:error.code??'REFERENCE_RESPONSE_INVALID',outcome:null,modelClaims:null};
 }
 return {...base,...proposalMetrics(outcome),outcome,modelClaims};
}
