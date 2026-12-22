// #603: read-only calibration for a fixed public scenario. No fetch, no live
// enablement, no reservation, no traveler data, and no persistence.
import {referenceWholeInput} from './reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from './reference-whole-task-definition.mjs';
import {referencePlanBudget,REFERENCE_PILOT_TIMEOUT_MS} from './reference-plan-budget.mjs';
import {referencePlanRequestBody,researchDiagnostics} from './providers.mjs';
import {readVersionedPlanTaskValue} from './reference-plan-task-result.mjs';
import {projectWholeReferenceJourney} from './reference-whole-journey-projection.mjs';
import {openAIRate,reportedOpenAIUsage} from './provider-meter.mjs';

import {liveCalibration,CALIBRATION_TIMEOUT_MS,CALIBRATION_RUN,selectWholePilot} from './reference-whole-pilot-selection.mjs';

const CASE='MAD-SEV-WHOLE-01';
// Public benchmark labels only; this comparison is not geographic identity.
const expectedCities=[['مدريد','Madrid'],['إشبيلية','اشبيلية','Sevilla','Seville']];
const originalDates=['2026-12-22','2026-12-23','2026-12-24','2026-12-25'];
export function wholeReferencePilotCase(env={}){
 const {requestId,runId}=selectWholePilot(env);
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
function identity(definition){
 const {task,strategy,version,fingerprint}=definition;
 return {task,strategy,version,fingerprint};
}
// Same request builder as the existing reference transport. This builds
// only the JSON body; it does not claim the configured model is available,
// that the budget is a monetary cap, or that the operator may dispatch.
export function wholeReferencePilotRequest(model,env={}){
 const {modelInput,ownedAppointments,tripDays}=context(env);
 return referencePlanRequestBody({...modelInput,ownedAppointments},
  {...referenceWholeTaskDefinition(),tripDays,pilotBudget:selectWholePilot(env).budget},model);
}
export function wholeReferencePilotPlan(env=process.env){
 const {modelInput,tripDays}=context(env);
 const model=typeof env.RIHLA_PLAN_MODEL==='string'&&env.RIHLA_PLAN_MODEL.trim()?env.RIHLA_PLAN_MODEL:null;
 const {caseId}=wholeReferencePilotCase(env);
 const expectedDates=caseId===CASE?originalDates:['2027-01-22','2027-01-23','2027-01-24','2027-01-25'];
 return {caseId,identity:identity(referenceWholeTaskDefinition()),model,tripDays,
  input:modelInput,expectedDates:[...expectedDates],expectedCityLabels:structuredClone(expectedCities),settings:{...(selectWholePilot(env).budget??referencePlanBudget(tripDays)),timeoutMs:liveCalibration(env)?CALIBRATION_TIMEOUT_MS:REFERENCE_PILOT_TIMEOUT_MS},
  requestBody:model===null?null:wholeReferencePilotRequest(model,env),networkExecutedByReport:false,
  monetaryCap:false,dispatchApproved:false};
}
function metrics(journey,expectedDates){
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
function checkedReport(response,input,ownedAppointments,expectedDates,linearReview){
 const claims=readVersionedPlanTaskValue(response,referenceWholeTaskDefinition());
 const projected=projectWholeReferenceJourney({response,input,ownedAppointments,linearReview});
 const journey=projected.journey??projected.candidate;
 return {result:projected.status,claims,projected,metrics:journey?metrics(journey,expectedDates):null};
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
export function wholeReferencePilotReport(response,{env=process.env,elapsedMs=null,linearReview=false}={}){
 const {input}=wholeReferencePilotCase(env),{ownedAppointments}=context(env);
 const {model,identity:expectedIdentity,settings,caseId,expectedDates}=wholeReferencePilotPlan(env);
 const raw=response?.raw,diagnostics=researchDiagnostics(raw);
 const usage=reportedOpenAIUsage(raw,model===null?null:openAIRate(env,model),'discovery');
 const base={caseId,expectedIdentity,requestedModel:model,
  reportedModel:typeof raw?.model==='string'?raw.model:null,
  settings,elapsedMs:Number.isFinite(elapsedMs)&&elapsedMs>=0?elapsedMs:null,diagnostics,usage,
  costBasis:'estimated_from_reported_usage_not_invoice',searchObserved:diagnostics.completedSearchCalls>0,
  citationAnnotations:diagnostics.citations,providerReportedSourceRefs:sourceRefs(raw),
  networkExecutedByReport:false,
  independentReview:'pending',bookingExecuted:false};
 try{return {...base,...checkedReport(response,input,ownedAppointments,expectedDates,linearReview)}}
 catch(error){return {...base,result:'unreadable',errorCode:error.code??'REFERENCE_RESPONSE_INVALID',
  claims:null,projected:null,metrics:null}}
}
