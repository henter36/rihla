import {assertStructuredDiscoveryIdentity,MODEL_FIRST_SCHEDULE_VERSION} from './research-model-first-definition.mjs';
import {validateScheduleHints} from './research-model-schedule-proposals.mjs';
import {projectConsultedSourceCheckpoint,validateConsultedSourceCheckpoint} from './research-model-first-source-replay.mjs';
import {isDeepStrictEqual} from 'node:util';
// M1 offline slice: use the same durable discovery checkpoint and candidate
// normalizer as legacy. No live provider client or additional data store.
import {parseResearch,ProviderError} from './providers.mjs';
import {replayStructuredCalibration} from './research-model-first-calibration.mjs';
import {validateDiscoveryCheckpoint} from './research-plan.mjs';
import {research} from './validate.mjs';
import {projectCandidateTrace} from './research-candidate-trace.mjs';
import {traceUnavailableFields} from './research-diagnostic-status.mjs';

// Only diagnostic projection errors are recoverable here. A malformed
// provider response, wrong request identity or invalid candidate checkpoint
// still fails the existing stage/recovery checks.
function traceFields(normalized){
 try{
  return {generatedCandidates:normalized.generatedCandidates,candidateTrace:projectCandidateTrace(normalized.candidateTrace,normalized.generatedCandidates,normalized.cards)};
 }catch(e){
  if(e?.code!=='INVALID_CANDIDATE_TRACE')throw e;
  return traceUnavailableFields();
 }
}
export function projectModelFirstCheckpoint(raw,body,{modelBudgetProfile='legacy',modelFirstDefinition,consultedSourceFallback=false,hosts}={}){
 const input=research(body);
 const definition=modelFirstDefinition===undefined?undefined:assertStructuredDiscoveryIdentity(modelFirstDefinition);
 if(consultedSourceFallback&&definition?.version===MODEL_FIRST_SCHEDULE_VERSION){
  const fallback=projectConsultedSourceCheckpoint(raw,input,{hosts,modelBudgetProfile,modelFirstDefinition:definition});
  if(fallback)return validateModelFirstCheckpoint(fallback,input,{modelBudgetProfile,modelFirstDefinition:definition,consultedSourceFallback,hosts});
 }
 const report=parseResearch(raw);
 const normalized=replayStructuredCalibration(raw,input,{modelBudgetProfile,acceptVisitProposals:true,requiredVersion:definition?.version});
 const sources=items=>items.map(s=>({url:s.url,title:typeof s.title==='string'?s.title.slice(0,300):''}));
 return {version:1,status:'research_candidate',researchStrategy:'model_first',destination:input.destination,startDate:input.startDate,endDate:input.endDate,
  ...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile,allowEmpty:false}),...(definition?{modelFirstDefinition:definition}:{}),cards:normalized.cards,...(normalized.modelScheduleHints===undefined?{}:{modelScheduleHints:normalized.modelScheduleHints}),...traceFields(normalized),rejected:normalized.rejected,rejections:normalized.rejections,unparsedEvidenceBlocks:[],evidenceBlockCount:normalized.attributedCandidates,
  sources:sources(report.sources),consultedSources:sources(report.consultedSources),checkedAt:report.checkedAt,searchCalls:report.searchCalls};
}
export function validateModelFirstCheckpoint(checkpoint,input,options){
 if(checkpoint?.researchStrategy!=='model_first')throw new ProviderError('INVALID_DISCOVERY_CHECKPOINT','استراتيجية نتيجة الاكتشاف المحفوظة لا تطابق الطلب');
 const validated=validateDiscoveryCheckpoint(checkpoint,input,options);
 validateConsultedSourceCheckpoint(validated,options);
 if(options?.modelFirstDefinition!==undefined&&!isDeepStrictEqual(validated.modelFirstDefinition,assertStructuredDiscoveryIdentity(options.modelFirstDefinition)))throw new ProviderError('INVALID_DISCOVERY_CHECKPOINT','نسخة تعريف الاكتشاف المحفوظ لا تطابق الطلب');
 if(validated.modelFirstDefinition?.version===MODEL_FIRST_SCHEDULE_VERSION){validateScheduleHints(validated.modelScheduleHints,validated.cards,input)}
 else if(validated.modelScheduleHints!==undefined){throw new ProviderError('INVALID_DISCOVERY_CHECKPOINT','اقتراحات التوقيت لا تطابق تعريف الاكتشاف')}
 // Checkpoints written before this diagnostic was added can still be replayed;
 // their missing trace is unknown, not zero lost candidates.
 const {candidateTrace,generatedCandidates,candidateTraceDiagnostic,...rest}=validated;
 if(candidateTraceDiagnostic!==undefined)return {...rest,...traceUnavailableFields()};
 if(candidateTrace===undefined&&generatedCandidates===undefined)return validated;
 return {...rest,...traceFields({candidateTrace,generatedCandidates,cards:validated.cards})};
}
