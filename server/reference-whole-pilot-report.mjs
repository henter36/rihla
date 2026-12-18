// #603: read-only calibration for a fixed public scenario. No fetch, no live
// enablement, no reservation, no traveler data, and no persistence.
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {referencePlanBudget,REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';
import {referencePlanRequestBody,researchDiagnostics,parseResearch} from './providers.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {projectWholeReferenceJourney} from './reference-whole-journey-projection.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';

const CASE='MAD-SEV-WHOLE-01';
// Public benchmark labels only; this comparison is not geographic identity.
const expectedCities=[['مدريد','Madrid'],['إشبيلية','اشبيلية','Sevilla','Seville']];
const expectedDates=['2026-12-22','2026-12-23','2026-12-24','2026-12-25'];
export function wholeReferencePilotCase(){
 return {caseId:CASE,input:{requestId:'11111111-1111-4111-8111-111111111111',
  origin:'الرياض',originCountry:'السعودية',destination:'مدريد وإشبيلية',startDate:'2026-12-22',
  endDate:'2026-12-25',travelers:{adults:2,children:1},consent:true}};
}
function context(){return referenceWholeInput(wholeReferencePilotCase().input)}
function identity(definition){
 const {task,strategy,version,fingerprint}=definition;
 return {task,strategy,version,fingerprint};
}
// Same request builder as the existing reference transport. This builds
// only the JSON body; it does not claim the configured model is available,
// that the budget is a monetary cap, or that the operator may dispatch.
export function wholeReferencePilotRequest(model){
 const {modelInput,ownedAppointments,tripDays}=context();
 return referencePlanRequestBody({...modelInput,ownedAppointments},
  {...referenceWholeTaskDefinition(),tripDays},model);
}
export function wholeReferencePilotPlan(env=process.env){
 const {modelInput,tripDays}=context();
 const model=typeof env.RIHLA_PLAN_MODEL==='string'&&env.RIHLA_PLAN_MODEL.trim()?env.RIHLA_PLAN_MODEL:null;
 return {caseId:CASE,identity:identity(referenceWholeTaskDefinition()),model,tripDays,
  input:modelInput,expectedDates:[...expectedDates],expectedCityLabels:structuredClone(expectedCities),settings:{...referencePlanBudget(tripDays),timeoutMs:REFERENCE_PILOT_TIMEOUT_MS},
  requestBody:model===null?null:wholeReferencePilotRequest(model),networkExecutedByReport:false,
  monetaryCap:false,dispatchApproved:false};
}
function metrics(journey){
 const {referencePlan:{days},stops,travelSegments,lodging}=journey;
 const plannedDates=days.map(day=>day.date),cities=stops.map(stop=>stop.city);
 return {plannedDates,cities,expectedDatesMatched:JSON.stringify(plannedDates)===JSON.stringify(expectedDates),
  expectedCityLabelsMatched:expectedCities.every(labels=>labels.some(label=>cities.some(city=>city.trim().toLowerCase()===label.toLowerCase()))),
  scheduledVisits:days.reduce((n,day)=>n+day.visits.length,0),
  preliminaryOptions:days.reduce((n,day)=>n+day.preliminaryOptions.length,0),
  mainTransportSegments:travelSegments.length,
  transportAlternatives:travelSegments.reduce((n,segment)=>n+segment.alternatives.length,0),
  lodgingNights:lodging.reduce((n,group)=>n+group.nights.length,0),
  lodgingOptions:lodging.reduce((n,group)=>n+group.options.length,0)};
}
function checkedReport(response,input,ownedAppointments){
 const claims=readVersionedPlanTaskValue(response,referenceWholeTaskDefinition());
 const projected=projectWholeReferenceJourney({response,input,ownedAppointments});
 const journey=projected.journey??projected.candidate;
 return {result:projected.status,claims,projected,metrics:journey?metrics(journey):null};
}
function sourceRefs(raw){
 try{
  const evidence=parseResearch(raw);
  return {consulted:evidence.consultedSources.map(source=>source.url),cited:evidence.sources.map(source=>source.url)};
 }catch{return null}
}
// The response may be synthetic or previously captured. Diagnostics are
// observations of provided JSON, never proof of external execution or of
// the accuracy of citations. Keep public-case claims for independent review;
// exclude the raw response journal, headers, credentials and environment.
export function wholeReferencePilotReport(response,{env=process.env,elapsedMs=null}={}){
 const {input}=wholeReferencePilotCase(),{ownedAppointments}=context();
 const {model,identity:expectedIdentity,settings}=wholeReferencePilotPlan(env);
 const raw=response?.raw,diagnostics=researchDiagnostics(raw);
 const usage=reportedOpenAIUsage(raw,model===null?null:openAIRate(env,model),'discovery');
 const base={caseId:CASE,expectedIdentity,requestedModel:model,
  reportedModel:typeof raw?.model==='string'?raw.model:null,
  settings,elapsedMs:Number.isFinite(elapsedMs)&&elapsedMs>=0?elapsedMs:null,diagnostics,usage,
  costBasis:'estimated_from_reported_usage_not_invoice',searchObserved:diagnostics.completedSearchCalls>0,
  citationAnnotations:diagnostics.citations,providerReportedSourceRefs:sourceRefs(raw),
  networkExecutedByReport:false,
  independentReview:'pending',bookingExecuted:false};
 try{return {...base,...checkedReport(response,input,ownedAppointments)}}
 catch(error){return {...base,result:'unreadable',errorCode:error.code??'REFERENCE_RESPONSE_INVALID',
  claims:null,projected:null,metrics:null}}
}
