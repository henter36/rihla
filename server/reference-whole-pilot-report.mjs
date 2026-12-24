// #603: read-only calibration for a fixed public scenario. No fetch, no live
// enablement, no reservation, no traveler data, and no persistence.
import {calibrationCase} from './reference-whole-calibration-cases.mjs';
import {inspectCalibrationScenario} from './reference-whole-calibration-diagnostics.mjs';
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {referencePlanBudget,REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';
import {referencePlanRequestBody,researchDiagnostics} from './providers.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {projectWholeReferenceJourney} from './reference-whole-journey-projection.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';

import {calibrationTimeoutMs,CALIBRATION_RUN,selectWholePilot} from './reference-whole-pilot-selection.mjs';

const CASE='MAD-SEV-WHOLE-01';
// Public benchmark labels only; this comparison is not geographic identity.
const expectedCities=[['مدريد','Madrid'],['إشبيلية','اشبيلية','Sevilla','Seville']];
const originalDates=['2026-12-22','2026-12-23','2026-12-24','2026-12-25'];
export function wholeReferencePilotCase(env={}){
 const {requestId,runId}=selectWholePilot(env);
 const calibration=calibrationCase(runId);
 if(calibration)return {caseId:calibration.caseId,input:calibration.input};
 if(runId===CALIBRATION_RUN){
  return {caseId:'MAD-SEV-CAL-03',input:{requestId,origin:'الرياض',originCountry:'السعودية',
   destination:'مدريد وإشبيلية',startDate:'2027-01-22',endDate:'2027-01-25',travelers:{adults:2,children:0},
   planning:{zone:'Europe/Madrid'},fixedAppointments:[{date:'2027-01-23',title:'موعد محمي — معايرة',
    place:'متحف برادو',start:900,duration:60}],consent:true}};
 }
 return {caseId:CASE,input:{requestId,
  origin:'الرياض',originCountry:'السعودية',destination:'مدريد وإشبيلية',startDate:'2026-12-22',
  endDate:'2026-12-25',travelers:{adults:2,children:1},consent:true}};
}
function context(env){return referenceWholeInput(wholeReferencePilotCase(env).input)}
// Context belongs to the experiment, not the browser or an answer fixture.
// Share the builder with actual dispatch so the receipt fingerprints precisely
// the body sent; the original and CAL-03 bytes remain unchanged.
export function wholeReferencePilotModelInput(env){
 const normalized=context(env),definition=calibrationCase(selectWholePilot(env).runId);
 if(!definition)return normalized;
 return {...normalized,modelInput:{...normalized.modelInput,travelerScenario:definition.scenario}};
}
function datesBetween(startDate,count){
 return Array.from({length:count},(_,i)=>new Date(Date.parse(startDate)+i*86400000).toISOString().slice(0,10));
}
function identity(definition){
 const {task,strategy,version,fingerprint}=definition;
 return {task,strategy,version,fingerprint};
}
// Same request builder as the existing reference transport. This builds
// only the JSON body; it does not claim the configured model is available,
// that the budget is a monetary cap, or that the operator may dispatch.
export function wholeReferencePilotRequest(model,env={}){
 const {modelInput,ownedAppointments,tripDays}=wholeReferencePilotModelInput(env);
 return referencePlanRequestBody({...modelInput,ownedAppointments},
  {...referenceWholeTaskDefinition(),tripDays,pilotBudget:selectWholePilot(env).budget},model);
}
export function wholeReferencePilotPlan(env=process.env){
 const {modelInput,tripDays}=wholeReferencePilotModelInput(env);
 const model=typeof env.RIHLA_PLAN_MODEL==='string'&&env.RIHLA_PLAN_MODEL.trim()?env.RIHLA_PLAN_MODEL:null;
 const {caseId}=wholeReferencePilotCase(env);
 const calibration=calibrationCase(selectWholePilot(env).runId);
 const historicalDates=caseId===CASE?originalDates:['2027-01-22','2027-01-23','2027-01-24','2027-01-25'];
 const expectedDates=calibration?datesBetween(modelInput.startDate,tripDays):historicalDates;
 return {caseId,identity:identity(referenceWholeTaskDefinition()),model,tripDays,
  input:modelInput,expectedDates:[...expectedDates],expectedCityLabels:structuredClone(calibration?.cities??expectedCities),settings:{...(selectWholePilot(env).budget??referencePlanBudget(tripDays)),timeoutMs:calibrationTimeoutMs(env)??REFERENCE_PILOT_TIMEOUT_MS},
  requestBody:model===null?null:wholeReferencePilotRequest(model,env),networkExecutedByReport:false,
  monetaryCap:false,dispatchApproved:false};
}
function metrics(journey,expectedDates,cityLabels){
 const {referencePlan:{days},stops,travelSegments,lodging}=journey;
 const plannedDates=days.map(day=>day.date),cities=stops.map(stop=>stop.city);
 return {plannedDates,cities,expectedDatesMatched:JSON.stringify(plannedDates)===JSON.stringify(expectedDates),
  expectedCityLabelsMatched:cityLabels.every(labels=>labels.some(label=>cities.some(city=>city.trim().toLowerCase()===label.toLowerCase()))),
  scheduledVisits:days.reduce((n,day)=>n+day.visits.length,0),
  preliminaryOptions:days.reduce((n,day)=>n+day.preliminaryOptions.length,0),
  mainTransportSegments:travelSegments.length,
  transportAlternatives:travelSegments.reduce((n,segment)=>n+segment.alternatives.length,0),
  lodgingNights:lodging.reduce((n,group)=>n+group.nights.length,0),
  lodgingOptions:lodging.reduce((n,group)=>n+group.options.length,0)};
}
function checkedReport(response,input,ownedAppointments,plan,{linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07,legacyQualifiedBoundaries}){
 const claims=readVersionedPlanTaskValue(response,referenceWholeTaskDefinition());
 let projected=projectWholeReferenceJourney({response,input,ownedAppointments,linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07,legacyQualifiedBoundaries});
 const journey=projected.journey??projected.candidate;
 if(journey){
  const extra=inspectCalibrationScenario(input,journey);
  if(extra.length)projected={status:'review_needed',candidate:journey,issues:[...(projected.issues??[]),...extra],pending:projected.pending};
 }
 return {result:projected.status,claims,projected,metrics:journey?metrics(journey,plan.expectedDates,plan.expectedCityLabels):null};
}
const rows=value=>Array.isArray(value)?value:[];
function httpsRef(value){
 if(typeof value!=='string')return false;
 try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password}
 catch{return false}
}
function urls(values){
 return [...new Set(values.map(value=>value?.url).filter(value=>httpsRef(value)))];
}
function sourceRefs(raw){
 const output=rows(raw?.output);
 const calls=output.filter(item=>item?.type==='web_search_call'&&item.status==='completed');
 const texts=output.filter(item=>item?.type==='message').flatMap(item=>rows(item.content))
  .filter(part=>part?.type==='output_text'&&typeof part.text==='string'&&part.text.trim());
 const cited=urls(texts.flatMap(part=>rows(part.annotations)).filter(item=>item?.type==='url_citation'));
 if(!calls.length&&!cited.length)return null;
 // Structured output may omit textual citations even after real searches.
 // Do not discard the separate provider-reported consulted list in that case.
 return {consulted:urls(calls.flatMap(call=>rows(call.action?.sources))),cited};
}
// The response may be synthetic or previously captured. Diagnostics are
// observations of provided JSON, never proof of external execution or of
// the accuracy of citations. Keep public-case claims for independent review;
// exclude the raw response journal, headers, credentials and environment.
export function wholeReferencePilotReport(response,{env=process.env,elapsedMs=null,linearReview=false,legacyDaily=false,legacyHotelChains=false,legacyCheckoutBinding=false,legacyIncompleteBoundaries=false,legacyCal07=false,legacyQualifiedBoundaries=false}={}){
 const {input}=wholeReferencePilotCase(env),{ownedAppointments}=context(env);
 const plan=wholeReferencePilotPlan(env);
 const {model,identity:expectedIdentity,settings,caseId}=plan;
 const raw=response?.raw,diagnostics=researchDiagnostics(raw);
 const usage=reportedOpenAIUsage(raw,model===null?null:openAIRate(env,model),'discovery');
 const base={caseId,expectedIdentity,requestedModel:model,
  reportedModel:typeof raw?.model==='string'?raw.model:null,
  settings,elapsedMs:Number.isFinite(elapsedMs)&&elapsedMs>=0?elapsedMs:null,diagnostics,usage,
  costBasis:'estimated_from_reported_usage_not_invoice',searchObserved:diagnostics.completedSearchCalls>0,
  citationAnnotations:diagnostics.citations,providerReportedSourceRefs:sourceRefs(raw),
  networkExecutedByReport:false,
  independentReview:'pending',bookingExecuted:false};
 try{return {...base,...checkedReport(response,input,ownedAppointments,plan,{linearReview,legacyDaily,legacyHotelChains,legacyCheckoutBinding,legacyIncompleteBoundaries,legacyCal07,legacyQualifiedBoundaries})}}
 catch(error){return {...base,result:'unreadable',errorCode:error.code??'REFERENCE_RESPONSE_INVALID',
  claims:null,projected:null,metrics:null}}
}
