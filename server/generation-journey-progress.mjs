// Durable progress must not serialize provider results or source page bodies.
// Progress alone is not a replayable journey state; external results must be supplied separately.
import {pilotFailureDiagnostics} from './research-v3-pilot-report.mjs';
import {isDeepStrictEqual} from 'node:util';
import {journeyPolicyFingerprint} from './generation-journey-policy.mjs';
const PROVIDERS=new Set(['provider:discovery','provider:primary_review','provider:supplement_discovery','provider:supplement_review','provider:critical_review']);
const STAGES=new Set([...PROVIDERS,'extract_local','review_primary','inspect_primary','reconcile_primary','discover_supplement','review_supplement','inspect_supplement','reconcile_final','reconcile_targeted_review','inspect_critical','reconcile_critical']);
const EXTERNAL=new Set([...PROVIDERS,'inspect_primary','inspect_supplement','inspect_critical']);
const STATES=new Set(['created','running','completed','blocked']);
const STEP_STATES=new Set(['started','completed','failed']);
const stamp=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
const fail=()=>Object.assign(Error('GENERATION_PROGRESS_INVALID'),{code:'GENERATION_PROGRESS_INVALID'});
const pilotFailureCodes=new Set(['UNSOURCED_RESULT','PROVIDER_UNAVAILABLE','PROVIDER_ERROR','NOT_CONFIGURED','BAD_INPUT','PROVIDER_DAILY_LIMIT_REACHED','PROVIDER_DAILY_LIMIT_DISABLED','PROVIDER_DUPLICATE_IN_FLIGHT','MODEL_REQUEST_BUDGET_EXHAUSTED','PILOT_USD_CAP_REACHED','PILOT_COST_BOUND_EXCEEDED','PILOT_REQUEST_INVALID','USAGE_LEDGER_UNAVAILABLE','STAGE_FAILED']);
function projectPilotFailure(name,step){
 if(name!=='provider:supplement_discovery'||step.status!=='failed'||step.pilotFailure===undefined)return {};
 const code=pilotFailureCodes.has(step.pilotFailure?.code)?step.pilotFailure.code:'STAGE_FAILED';
 return {pilotFailure:{code,researchDiagnostics:pilotFailureDiagnostics({code,diagnostics:step.pilotFailure?.researchDiagnostics})}};
}
function stageEntry(name,step){
 if(!STAGES.has(name)||!STEP_STATES.has(step?.status)||!stamp(step.startedAt)){throw fail()}
 if(step.status==='completed'&&(!stamp(step.completedAt)||step.completedAt<step.startedAt)){throw fail()}
 const definition=step.modelFirstDefinition;
 if(definition!==undefined&&(name!=='provider:discovery'||![1,2,3].includes(definition?.version)||!/^([a-f0-9]{64})$/.test(definition?.fingerprint??'')))throw fail();
 return {name,status:step.status,startedAt:step.startedAt,...(definition===undefined?{}:{modelFirstDefinition:{version:definition.version,fingerprint:definition.fingerprint}}),...(step.status==='completed'?{completedAt:step.completedAt}:{}),...projectPilotFailure(name,step)};
}
export function projectJourneyProgress(state){
 if(state?.version!==1||!STATES.has(state.status)||!stamp(state.createdAt)||!state.stages||Array.isArray(state.stages)||typeof state.stages!=='object'){throw fail()}
 const stages=Object.entries(state.stages).map(([name,step])=>stageEntry(name,step));
 return {version:1,createdAt:state.createdAt,status:state.status,stages,...(state.hosts===undefined?{}:{sourcePolicyFingerprint:journeyPolicyFingerprint(state)})};
}
const needsReview=()=>Object.assign(Error('STAGE_REQUIRES_REVIEW'),{code:'STAGE_REQUIRES_REVIEW'});
function checkpointKind(name,value){
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 if(name==='provider:discovery'||name==='provider:supplement_discovery'){
  return value.version===1&&value.status==='research_candidate'&&Array.isArray(value.cards);
 }
 if(PROVIDERS.has(name)){
  return value.version===1&&value.status==='review_checkpoint'&&Array.isArray(value.findings)&&Array.isArray(value.rejected);
 }
 return value.status==='direct_source_inspection'&&Array.isArray(value.pages)&&Number.isSafeInteger(value.sourceRequests)&&value.sourceRequests>=0;
}
// Internal reconstruction only. The caller must validate source policy and
// checkpoint identities against the original job before enabling execution.
export function restoreJourneyProgress(progress,results){
 if(progress?.version!==1||!stamp(progress.createdAt)||!Array.isArray(progress.stages)||!results||typeof results!=='object'||Array.isArray(results))throw fail();
 if(!['created','running'].includes(progress.status))throw needsReview();
 if(progress.status==='created'&&progress.stages.length)throw fail();
 const stages={};
 for(const entry of progress.stages){
  const {name,...step}=stageEntry(entry?.name,entry);
  if(Object.hasOwn(stages,name))throw fail();
  if(step.status==='failed')throw needsReview();
  if(EXTERNAL.has(name)){
   if(step.status!=='completed'||!Object.hasOwn(results,name)||!checkpointKind(name,results[name]))throw needsReview();
   step.value=structuredClone(results[name]);
  }
  stages[name]=step;
 }
 if(Object.keys(results).some(name=>!EXTERNAL.has(name)||!Object.hasOwn(stages,name)))throw fail();
 return {createdAt:progress.createdAt,status:progress.status,stages};
}
// Ownership transfer is allowed only if the durable journal proves that no
// external operation has an unresolved outcome. Results/policy are validated
// separately before the recovered worker is allowed to execute.
export function assertRecoverableJourneyProgress(progress){
 if(progress===null)return;
 if(progress?.version!==1||!stamp(progress.createdAt)||!Array.isArray(progress.stages))throw fail();
 if(!['created','running'].includes(progress.status))throw needsReview();
 if(progress.status==='created'&&progress.stages.length)throw fail();
 const seen=new Set();
 for(const entry of progress.stages){
  const step=stageEntry(entry?.name,entry);
  if(seen.has(step.name))throw fail();
  seen.add(step.name);
  if(step.status==='failed'||(EXTERNAL.has(step.name)&&step.status!=='completed'))throw needsReview();
 }
}
export function validateJourneyProgressAdvance(previous,next){
 if(!previous)return;
 if(previous.createdAt!==next.createdAt||previous.status==='completed'||previous.status==='blocked'||previous.sourcePolicyFingerprint!==next.sourcePolicyFingerprint){throw fail()}
 const byName=new Map(next.stages.map(s=>[s.name,s]));
 for(const prior of previous.stages){
  const step=byName.get(prior.name);
  if(!step||step.startedAt!==prior.startedAt||!isDeepStrictEqual(step.modelFirstDefinition,prior.modelFirstDefinition)){throw fail()}
  if(prior.status!=='started'&&(step.status!==prior.status||step.completedAt!==prior.completedAt||!isDeepStrictEqual(step.pilotFailure,prior.pilotFailure))){throw fail()}
 }
}
export function journeyProgressStage(progress){
 if(!progress)return 'acceptance';
 const latest=progress.stages.at(-1)?.name;
 if(progress.status==='completed')return 'planning';
 if(!latest||['provider:discovery','extract_local','discover_supplement','provider:supplement_discovery'].includes(latest))return 'discovery';
 return 'verification';
}
