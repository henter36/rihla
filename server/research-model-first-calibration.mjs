// #483: offline experiment only. No transport, environment keys, production
// configuration, or independent trip model. Provider compatibility is unproven.
import {projectScheduleProposals} from './research-model-schedule-proposals.mjs';
import {pendingModelVisitProposal} from './research-model-visit-estimate.mjs';
import {discoveryRequestBody,parseResearch,ProviderError} from './providers.mjs';
import {normalizeActivities,projectDiscoveryCheckpoint,buildPreview,planningInput} from './research-plan.mjs';

import {modelFirstGoal as goal,modelFirstCalibrationSchema,modelFirstVisitSchema,modelFirstScheduleSchema,structuredDiscoveryDefinition,MODEL_FIRST_CALIBRATION_VERSION,MODEL_FIRST_VISIT_VERSION,MODEL_FIRST_SCHEDULE_VERSION} from './research-model-first-definition.mjs';
export {modelFirstCalibrationSchema,modelFirstVisitSchema} from './research-model-first-definition.mjs';
export function calibrationRequests(input,{model,modelBudgetProfile='legacy',naturalRequest}={}){
 const A=discoveryRequestBody(input,{model,modelBudgetProfile});
 // Retain identical structured context in every arm; an actual original
 // request, if available, is included in every arm rather than fabricated.
 const shared=naturalRequest===undefined?A.input:JSON.stringify({context:input,naturalRequest});
 const common={...A,input:shared};
 const B={...common,instructions:goal+' لكل نشاط كتلة مرقمة: 1) الاسم — المكان الفعلي — تفاصيل الموعد. استخدم FIXED YYYY-MM-DD HH:MM–HH:MM للجلسة المثبتة وPLACE: للمكان الدائم. اذكر المدة بالدقائق والاستشهاد داخل الكتلة.'};
 const {instructions,format}=structuredDiscoveryDefinition(MODEL_FIRST_CALIBRATION_VERSION);
 const C={...common,instructions,text:{format}};
 return {A:common,B,C};
}
 // M1 opt-in request; M0 comparison remains reproducible and unchanged.
export function structuredVisitRequest(input,options){
 const {C}=calibrationRequests(input,options);
 const {instructions,format}=structuredDiscoveryDefinition(MODEL_FIRST_VISIT_VERSION);
 return {...C,instructions,text:{format}};
}
export function structuredScheduleRequest(input,options){
 const {C}=calibrationRequests(input,options);
 const {instructions,format}=structuredDiscoveryDefinition(MODEL_FIRST_SCHEDULE_VERSION);
 return {...C,instructions,text:{format}};
}
function matches(value,schema){
 if(schema.enum&&!schema.enum.includes(value))return false;
 const types=Array.isArray(schema.type)?schema.type:[schema.type];
 return types.some(type=>{
  if(type==='null')return value===null;
  if(type==='integer')return Number.isInteger(value);
  if(type==='string')return typeof value==='string';
  if(type==='array')return Array.isArray(value)&&value.every(x=>matches(x,schema.items));
  if(type==='object')return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===schema.required.length&&schema.required.every(k=>Object.hasOwn(value,k)&&matches(value[k],schema.properties[k]));
  return false;
 });
}
const invalid=()=>new ProviderError('INVALID_EXTRACTION','استجابة معايرة منظمة غير صالحة');
 // Reuse the exact V3 schema for the separate consulted-source experiment.
export function parseStructuredScheduleText(text){
 let parsed;
 try{parsed=JSON.parse(text)}catch{throw invalid()}
 if(!matches(parsed,modelFirstScheduleSchema))throw invalid();
 return parsed;
}

function citedQuote(part,card){
 // Do not assign a global citation to every activity. This is an offline
 // hypothesis about annotation placement, to be checked against real output.
 const encoded=JSON.stringify(card.quote);
 const start=part.text.indexOf(encoded);
 if(start<0||part.text.includes(encoded,start+encoded.length))return null;
 const from=Array.from(part.text.slice(0,start)).length;
 const to=from+Array.from(encoded).length;
 return part.annotations.find(a=>a.url===card.sourceUrl&&Number.isInteger(a.start_index)&&Number.isInteger(a.end_index)&&a.start_index>=from&&a.end_index<=to&&a.end_index>a.start_index)??null;
}
export function replayStructuredCalibration(raw,input,{modelBudgetProfile='legacy',acceptVisitProposals=false,requiredVersion}={}){
 const report=parseResearch(raw);
 if(report.citationParts.length!==1)throw invalid();
 const part=report.citationParts[0];
 let parsed;
 try{parsed=JSON.parse(part.text)}catch{throw invalid()}
 const withSchedule=acceptVisitProposals&&requiredVersion===MODEL_FIRST_SCHEDULE_VERSION&&parsed?.schemaVersion===MODEL_FIRST_SCHEDULE_VERSION;
 const withProposals=withSchedule||(acceptVisitProposals&&parsed?.schemaVersion===2);
 let version=MODEL_FIRST_CALIBRATION_VERSION;
 if(withProposals)version=MODEL_FIRST_VISIT_VERSION;
 if(withSchedule)version=MODEL_FIRST_SCHEDULE_VERSION;
 if(requiredVersion!==undefined&&requiredVersion!==version)throw invalid();
 const schemas={[MODEL_FIRST_CALIBRATION_VERSION]:modelFirstCalibrationSchema,[MODEL_FIRST_VISIT_VERSION]:modelFirstVisitSchema,[MODEL_FIRST_SCHEDULE_VERSION]:modelFirstScheduleSchema};
 if(!matches(parsed,schemas[version]))throw invalid();
 const segments=[],activities=parsed.activities.map((card,i)=>{
  const evidenceId='e'+(i+1),annotation=citedQuote(part,card);
  if(annotation)segments.push({id:evidenceId,url:annotation.url,title:annotation.title,excerpt:card.quote,sources:[{url:annotation.url,title:annotation.title}]});
  const {sourceUrl,visitProposal,scheduleProposal,...activity}=card;
  return {...activity,evidenceId};
 });
 const normalized=normalizeActivities({activities},segments,input,{modelBudgetProfile,traceCandidates:true});
 const cards=withProposals?attachVisitProposals(normalized,parsed.activities):normalized.cards;
 return {...normalized,cards,...(withSchedule?{modelScheduleHints:projectScheduleProposals(normalized,parsed.activities,input)}:{}),generatedCandidates:activities.length,attributedCandidates:segments.length,searchCalls:report.searchCalls,usage:report.usage};
}

export function attachVisitProposals(normalized,activities){
 const proposals=new Map(normalized.candidateTrace.filter(row=>row.disposition==='selected_for_review').map(row=>[row.candidateId,activities[row.index].visitProposal]));
 return normalized.cards.map(card=>{
  const proposal=pendingModelVisitProposal(card,proposals.get(card.id));
  return proposal?{...card,modelVisitProposal:proposal}:card;
 });
}

// Compare only recorded responses, never issue a provider request here.
// Numbered evidence blocks are observable, not a count of all generated
// activities. The structured arm exposes its candidate count explicitly.
function numberedReplay(raw,input,modelBudgetProfile){
 const report=parseResearch(raw);
 const checkpoint=projectDiscoveryCheckpoint(report,input,{modelBudgetProfile});
 return {cards:checkpoint.cards,generatedCandidates:null,attributedCandidates:checkpoint.evidenceBlockCount,unparsedEvidenceBlocks:checkpoint.unparsedEvidenceBlocks.length,rejections:checkpoint.rejections,searchCalls:report.searchCalls,usage:report.usage};
}
function summarizeReplay(replay,input,planning){
 const preview=buildPreview(replay.cards,input,planning);
 const reasons={};
 for(const {reason} of replay.rejections)reasons[reason]=(reasons[reason]??0)+1;
 const unaccounted=replay.generatedCandidates===null?null:replay.generatedCandidates-(replay.candidateTrace?.length??0);
 return {generatedCandidates:replay.generatedCandidates,citedUnits:replay.attributedCandidates,unparsedEvidenceBlocks:replay.unparsedEvidenceBlocks??null,normalizedCandidates:replay.cards.length,normalizationRejections:reasons,unaccountedCandidates:unaccounted,scheduledCandidates:preview?.coverage.scheduledActivities??null,daysCovered:preview?.coverage.daysWithActivities??null,unscheduled:preview?.unscheduled??null,searchCalls:replay.searchCalls,usage:replay.usage,independentVerification:false,...(replay.candidateTrace?{candidateTrace:replay.candidateTrace}:{})};
}
export function compareCalibrationReplay({A,B,C},input,{modelBudgetProfile='legacy',planning}={}){
 const p=planningInput(planning);
 return {
  status:'offline_replay',
  A:summarizeReplay(numberedReplay(A,input,modelBudgetProfile),input,p),
  B:summarizeReplay(numberedReplay(B,input,modelBudgetProfile),input,p),
  C:summarizeReplay(replayStructuredCalibration(C,input,{modelBudgetProfile}),input,p),
  providerCost:null,providerLatency:null
 };
}
