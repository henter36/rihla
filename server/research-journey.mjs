import {pilotFailureDiagnostics} from './research-v3-pilot-report.mjs';
import {assertStructuredDiscoveryIdentity} from './research-model-first-definition.mjs';
import {validateModelBudgetProfile,modelJourneyBudget} from './research-model-budget.mjs';
import {DEFAULT_SOURCE_REQUESTS,validateSourceBudget,inspectionDeadlineMs} from './research-source-budget.mjs';
import {restoreJourneyProgress} from './generation-journey-progress.mjs';
import {assertJourneyPolicy,validateResearchStrategy} from './generation-journey-policy.mjs';
import {projectModelFirstCheckpoint,validateModelFirstCheckpoint} from './research-model-first-checkpoint.mjs';
import {projectInspectionCheckpoint} from './generation-inspection-checkpoint.mjs';
import {isDeepStrictEqual} from 'node:util';
import {assertRecoveredReview,assertRecoveredInspection} from './generation-recovery-evidence.mjs';
import {discoveryBrief} from './research-discovery-brief.mjs';
import {criticalFieldDiagnostics,criticalInspectionTargets} from './research-critical-fields.mjs';
import {criticalReviewTargets,applyCriticalReview} from './research-critical-review.mjs';
import {finalVerificationAudit} from './research-final-verification.mjs';
import {validateSourceRegistry,discoverySourceHints,journeySourceCoverage} from './research-source-coverage.mjs';
// One bounded workflow for a new trip. Dependency injection keeps tests offline.
export const JOURNEY_BUDGET=Object.freeze({providerRequests:4,toolCalls:34,outputTokens:59000,sourceRequests:DEFAULT_SOURCE_REQUESTS,notFinancialCap:true});
const fail=code=>Object.assign(new Error(code),{code});
const codeOf=e=>typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'STAGE_FAILED';
// Only explicitly local computations or orchestration with a separately
// journaled provider child can resume after a process interruption.
const LOCAL_STAGES=new Set(['extract_local','reconcile_primary','reconcile_final','reconcile_targeted_review','reconcile_critical']);
const CHILD_PROVIDER=new Map([['review_primary','provider:primary_review'],['discover_supplement','provider:supplement_discovery'],['review_supplement','provider:supplement_review']]);
function replayableStage(name,stages){
 if(LOCAL_STAGES.has(name))return true;
 const child=CHILD_PROVIDER.get(name);
 return !!child&&(!stages[child]||stages[child].status==='completed');
}
const cleanHosts=hosts=>Array.isArray(hosts)&&hosts.length>0&&hosts.length<=30&&hosts.every(h=>typeof h==='string'&&/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(h));
function compareHosts(a,b){
 if(a<b)return -1;
 if(a>b)return 1;
 return 0;
}
export function newJourneyState(input,hosts,now=Date.now(),sourceBudget=DEFAULT_SOURCE_REQUESTS,modelBudgetProfile='legacy',researchStrategy='legacy'){
 validateSourceBudget(sourceBudget);
 validateModelBudgetProfile(modelBudgetProfile);
 validateResearchStrategy(researchStrategy);
 if(!cleanHosts(hosts))throw fail('APPROVED_HOSTS_REQUIRED');
 return {version:1,input,hosts:[...new Set(hosts.map(s=>s.toLowerCase()))].sort(compareHosts),createdAt:now,stages:{},status:'created',sourceBudget,modelBudgetProfile,...(researchStrategy==='legacy'?{}:{researchStrategy})};
}
const reconstructedJourneys=new WeakSet();
const policyBoundJourneys=new WeakSet();
// No worker/HTTP activation: the owner-scoped loader must validate original
// input, checkpoint identities, current source policy and execution ownership.
export function restoreProjectedJourneyState(input,hosts,progress,results,sourceBudget=DEFAULT_SOURCE_REQUESTS,modelBudgetProfile='legacy',researchStrategy='legacy'){
 const restored=restoreJourneyProgress(progress,results);
 const state={...newJourneyState(input,hosts,restored.createdAt,sourceBudget,modelBudgetProfile,researchStrategy),...restored};
 reconstructedJourneys.add(state);
 return state;
}
// Strict entry point for a future owner-scoped recovery worker. Old journals
// without a fingerprint, or any changed source policy, cannot authorize replay.
function validateRecoveredInspections(results,hosts,sourceBudget){
 let requests=0;
 const allowed=new Set(hosts.map(h=>h.toLowerCase()));
 for(const name of ['inspect_primary','inspect_supplement','inspect_critical']){
  if(!Object.hasOwn(results,name))continue;
  const value=results[name];
  if(!isDeepStrictEqual(projectInspectionCheckpoint(value,allowed),value)){throw fail('STAGE_REQUIRES_REVIEW')}
  requests+=value.sourceRequests;
 }
 if(requests>sourceBudget){throw fail('STAGE_REQUIRES_REVIEW')}
}
export function restorePolicyBoundJourneyState(input,hosts,sourceRegistry,progress,results,sourceBudget=DEFAULT_SOURCE_REQUESTS,policyOptions='legacy'){
 const {modelBudgetProfile='legacy',researchStrategy='legacy',modelFirstModel,modelFirstDefinition,modelAvailability,consultedSourceFallback=false}=typeof policyOptions==='string'?{modelBudgetProfile:policyOptions}:policyOptions;
 validateSourceBudget(sourceBudget);
 assertJourneyPolicy(progress,{input,hosts,sourceRegistry,sourceBudget,modelBudgetProfile,researchStrategy,modelFirstModel,modelFirstDefinition,modelAvailability,consultedSourceFallback});
 validateRecoveredInspections(results,hosts,sourceBudget);
 const state=restoreProjectedJourneyState(input,hosts,progress,results,sourceBudget,modelBudgetProfile,researchStrategy);
 if(providerStageCount(state)>modelJourneyBudget(modelBudgetProfile).providerRequests){throw fail('STAGE_REQUIRES_REVIEW')}
 if(modelFirstModel!==undefined)state.modelFirstModel=modelFirstModel;
 if(consultedSourceFallback)state.consultedSourceFallback=true;
 if(modelFirstDefinition!==undefined){
  state.modelFirstDefinition=assertStructuredDiscoveryIdentity(modelFirstDefinition);
  const discovery=state.stages['provider:discovery'];
  if(discovery){
   if(!isDeepStrictEqual(discovery.modelFirstDefinition,state.modelFirstDefinition))throw fail('STAGE_REQUIRES_REVIEW');
   try{validateModelFirstCheckpoint(discovery.value,input,{modelBudgetProfile,modelFirstDefinition:state.modelFirstDefinition,consultedSourceFallback:state.consultedSourceFallback===true,hosts:new Set(state.hosts)})}catch{throw fail('STAGE_REQUIRES_REVIEW')}
  }
 }
 if(modelAvailability!==undefined)state.modelAvailability=modelAvailability;
 if(sourceRegistry!=null)state.sourceRegistry=validateSourceRegistry(sourceRegistry,input.destination);
 policyBoundJourneys.add(state);
 return state;
}
function providerStageCount(state){return Object.keys(state.stages).filter(k=>k.startsWith('provider:')).length;}
export function journeyBudget(state){
 return {...JOURNEY_BUDGET,...modelJourneyBudget(state.modelBudgetProfile),sourceRequests:validateSourceBudget(state.sourceBudget)};
}
export function journeySummary(state){
 const stages=Object.entries(state.stages??{}).map(([name,s])=>({name,status:s.status,...(s.code?{code:s.code}:{})}));
 const paid=stages.filter(s=>s.name.startsWith('provider:')).length;
 const sourceRequests=['inspect_primary','inspect_supplement','inspect_critical'].reduce((n,k)=>n+(state.stages?.[k]?.value?.sourceRequests??0),0);
 const result=state.result,sourceCoverage=journeySourceCoverage(state);
 return {status:state.status,canApprove:false,budget:journeyBudget(state),providerRequestsAttempted:paid,sourceRequests,stages,summary:result?.summary??null,coverage:result?.preview?.coverageQuality??null,...(state.indexLookup?{indexLookup:state.indexLookup}:{}),...(sourceCoverage?{sourceCoverage}:{}),...(state.criticalFields?{criticalFields:state.criticalFields}:{}),...(state.criticalInspection?{criticalInspection:state.criticalInspection}:{}),...(state.criticalReview?{criticalReview:state.criticalReview}:{}),...(state.finalVerification?{finalVerification:state.finalVerification}:{}),activities:result?.activities?.map(a=>({id:a.id,name:a.name,place:a.place,status:a.status,issues:a.issues,missing:a.missing,directEvidenceCount:a.directEvidenceCount}))??[],alternatives:result?.alternatives??[],note:'مسودة غير معتمدة؛ لا ضمان للتوفر أو المسار أو الحجز. عدد الطلبات يشمل المحاولات المسجلة وليس فاتورة المزود.'};
}
export async function runJourney(state,{services,save,env,fetcher}={}){
 if(state?.version!==1||!cleanHosts(state.hosts)||!state.stages||typeof save!=='function'||!services)throw fail('INVALID_JOURNEY_STATE');
 const sourceBudget=validateSourceBudget(state.sourceBudget),modelBudget=modelJourneyBudget(state.modelBudgetProfile);
 if(providerStageCount(state)>modelBudget.providerRequests){throw fail('STAGE_REQUIRES_REVIEW')}
 const {validate,discover,extract,enrich,inspect,reconcile,supplement}=services;
 const input=validate(state.input); // validate all input before any paid request
 const strategy=validateResearchStrategy(state.researchStrategy);
 // Internal offline service only. No HTTP/production configuration exposes it.
 if(strategy==='model_first'&&!state.stages['provider:discovery']&&typeof services.discoverStructured!=='function')throw fail('MODEL_FIRST_UNAVAILABLE');
 if(state.sourceRegistry)validateSourceRegistry(state.sourceRegistry,input.destination);
 if(state.status==='completed')return state.result;
 const stale=Date.now()-state.createdAt;
 if(!Number.isFinite(stale)||stale<0||stale>86400000)throw fail('JOURNEY_STALE');
 // A failed persistence operation is not a recoverable provider error.
 // Orchestrators may catch provider errors to produce a partial draft; a
 // checkpoint failure must halt the entire run before any further work.
 let checkpointFailed=false,checkpointFailure;
 const replayOrder=reconstructedJourneys.has(state)?Object.keys(state.stages):null;
 let replayIndex=0,rebuildDepth=0,replayFailure;
 function requireCheckpoint(){
  if(checkpointFailed){throw checkpointFailure}
  if(replayFailure){throw replayFailure}
 }
 function refuseReplay(){
  replayFailure??=fail('STAGE_REQUIRES_REVIEW');throw replayFailure;
 }
 function checkReplayOrder(name){
  if(!replayOrder||replayIndex===replayOrder.length)return;
  if(replayOrder[replayIndex]!==name)refuseReplay();
  replayIndex++;
 }
 async function rebuildCompleted(name,old,fn){
  if(!replayOrder||!replayableStage(name,state.stages))refuseReplay();
  rebuildDepth++;
  try{
   const value=await fn();
   requireCheckpoint();
   state.stages[name]={...old,value};return value;
  }catch(e){replayFailure??=e||fail('STAGE_REQUIRES_REVIEW');throw replayFailure}
  finally{rebuildDepth--}
 }
 async function persist(){
  requireCheckpoint();
  try{return await save(state)}
  catch(e){checkpointFailed=true;checkpointFailure=e;throw e}
 }
 // External calls are never repeated after a started/failed checkpoint.
 // Recompute interrupted local work, or replay an orchestrator whose child
 // call either never started or has a durable completed result.
 async function stage(name,fn){
  requireCheckpoint();checkReplayOrder(name);
  const old=state.stages[name];
  if(old?.status==='completed'){
   return Object.hasOwn(old,'value')?old.value:rebuildCompleted(name,old,fn);
  }
  if(rebuildDepth)refuseReplay();
  if(old&&(old.status!=='started'||!replayableStage(name,state.stages)))throw fail('STAGE_REQUIRES_REVIEW');
  state.stages[name]=old??{status:'started',startedAt:Date.now(),...(name==='provider:discovery'&&state.modelFirstDefinition?{modelFirstDefinition:state.modelFirstDefinition}:{})};
  await persist();
  let value;
  try{value=await fn();}
  catch(e){
   requireCheckpoint();
   state.stages[name]={...state.stages[name],status:'failed',code:codeOf(e),...(state.consultedSourceFallback&&name==='provider:supplement_discovery'?{pilotFailure:{code:codeOf(e),researchDiagnostics:pilotFailureDiagnostics(e)}}:{})};
   await persist();throw e;
  }
  requireCheckpoint();
  // A failed checkpoint write must not be recorded as a provider failure.
  state.stages[name]={...state.stages[name],status:'completed',completedAt:Date.now(),value};
  await persist();return value;
 }
 function verifyRecovered(check){
  try{check()}catch{refuseReplay()}
 }
 const recovered=name=>policyBoundJourneys.has(state)&&replayOrder.includes(name);
 const paid=async(id,body,profile,reviewCards=body.candidates)=>{
 const name='provider:'+id;
 if(!Object.hasOwn(state.stages,name)&&providerStageCount(state)>=modelBudget.providerRequests){throw fail('MODEL_REQUEST_BUDGET_EXHAUSTED')}
 const providerOptions={env,fetcher,profile,...(state.modelBudgetProfile==='expanded_v1'?{modelBudgetProfile:state.modelBudgetProfile}:{})};
 const value=await stage(name,async()=>{
  if(profile==='review')return discover(body,providerOptions);
  const prior=state.stages.review_primary?.value?.cards??state.stages.extract_local?.value?.cards??[];
  const brief=discoveryBrief(input,{...(profile==='supplement'?{uncoveredDates:body.uncoveredDates,cards:prior}:{})});
  const context={...body,discoveryBrief:brief,...(state.sourceRegistry?{sourceDiscoveryPlan:discoverySourceHints(state.sourceRegistry,input.destination,journeySourceCoverage(state))}:{})};
  if(id==='discovery'&&strategy==='model_first'){
   const coveredContext=state.consultedSourceFallback?{...context,independentReaderCoverage:{exactHostnames:state.hosts,note:'Prefer original HTTPS pages on these exact hosts when relevant. Other discoveries are useful for coverage diagnosis but cannot be independently read under this pilot policy. Return the actual observed URL, never rewrite or invent it.'}}:context;
   const raw=await services.discoverStructured(state.modelAvailability===undefined?coveredContext:{...coveredContext,planningAvailability:state.modelAvailability},providerOptions);
   return projectModelFirstCheckpoint(raw,input,{modelBudgetProfile:state.modelBudgetProfile,modelFirstDefinition:state.modelFirstDefinition,consultedSourceFallback:state.consultedSourceFallback===true,hosts:new Set(state.hosts)});
  }
  return discover(context,providerOptions);
 });
 if(id==='discovery'&&strategy==='model_first')validateModelFirstCheckpoint(value,input,{modelBudgetProfile:state.modelBudgetProfile,modelFirstDefinition:state.modelFirstDefinition,consultedSourceFallback:state.consultedSourceFallback===true,hosts:new Set(state.hosts)});
 if(profile==='review'&&recovered(name)){verifyRecovered(()=>assertRecoveredReview(value,reviewCards,input))}
 return value;
 };
 async function inspectionStage(name,saved,options){
  const value=await stage(name,()=>inspect(saved,{...options,deadlineMs:inspectionDeadlineMs(sourceBudget,state.stages,name)}));
  if(recovered(name)){verifyRecovered(()=>assertRecoveredInspection(value,saved,options))}
  return value;
 }
 const hosts=new Set(state.hosts);
 state.status='running';await persist();
 try{
  let initial=input;
  if(!state.stages['provider:discovery']&&typeof services.lookupIndex==='function'){
   try{
    const index=await services.lookupIndex(input);
    if(index?.status!=='index_examined'||!Array.isArray(index.hints)||!Array.isArray(index.venues)||!Array.isArray(index.sessions))throw fail('INDEX_RESULT_INVALID');
    state.indexLookup={status:'examined',venueCount:index.venues.length,sessionCount:index.sessions.length,hintsSent:index.hints.length,externalDiscoveryRequired:true};
    initial={...input,sourceHints:index.hints.map(h=>h.sourceUrl),indexVenueHints:index.hints};
   }catch(e){state.indexLookup={status:'unavailable',code:codeOf(e),externalDiscoveryRequired:true};}
   await persist();
  }
  const report=await paid('discovery',initial,'discovery');
  const baseline=await stage('extract_local',()=>extract(input,{env,fetcher,reuseReport:report,localOnly:true,modelBudgetProfile:state.modelBudgetProfile}));
  const primary=await stage('review_primary',()=>enrich(input,baseline,{env,fetcher,allowSupplement:false,modelBudgetProfile:state.modelBudgetProfile,discoverer:(b,o)=>{
   if(o.profile!=='review')throw fail('UNEXPECTED_PROVIDER_PROFILE');
   return paid('primary_review',b,'review');
  }}));
  const primarySaved={input,at:state.createdAt,result:primary,modelBudgetProfile:state.modelBudgetProfile,...(state.sourceRegistry?{sourceRegistry:state.sourceRegistry}:{})};
  const inspection=await inspectionStage('inspect_primary',primarySaved,{hosts,maxPages:8});
  const draft=await stage('reconcile_primary',()=>reconcile(primarySaved,inspection));
  // Supplement only after the first source reconciliation. Do not extend
  // paid work after a failed primary review, even if gaps remain.
  let finalSaved=primarySaved,finalInspection=inspection;
  if(draft.discovery.required&&!primary.errors?.length){
   const additional=await stage('discover_supplement',()=>supplement(primarySaved,inspection,{supplement:true,env,fetcher,modelBudgetProfile:state.modelBudgetProfile,discoverer:(b,o)=>{
    if(o.profile!=='supplement')throw fail('UNEXPECTED_PROVIDER_PROFILE');
    return paid('supplement_discovery',b,'supplement');
   }}));
   const newCards=additional.supplementalCandidates??[];
   if(newCards.length){
    const reviewed=await stage('review_supplement',()=>enrich(input,{cards:newCards},{env,fetcher,allowSupplement:false,modelBudgetProfile:state.modelBudgetProfile,discoverer:(b,o)=>{
     if(o.profile!=='review')throw fail('UNEXPECTED_PROVIDER_PROFILE');
     return paid('supplement_review',b,'review');
    }}));
    finalSaved={...primarySaved,result:{...primary,supplementalCandidates:reviewed.cards,errors:[...(primary.errors??[]),...(reviewed.errors??[])]}};
    const extra=await inspectionStage('inspect_supplement',{input,modelBudgetProfile:state.modelBudgetProfile,result:{cards:reviewed.cards,supplementalCandidates:[]}},{hosts,maxPages:4});
    finalInspection={status:'direct_source_inspection',pages:[...inspection.pages,...extra.pages],skipped:[...(inspection.skipped??[]),...(extra.skipped??[])],sourceRequests:inspection.sourceRequests+extra.sourceRequests};
   }
  }
  let result=await stage('reconcile_final',()=>reconcile(finalSaved,finalInspection));
  const diagnosis=criticalFieldDiagnostics(finalSaved,finalInspection,result,hosts);
  const reviewTargets=criticalReviewTargets(finalSaved,result,diagnosis);
  let repairedIds=[];
  const priorPaid=Object.keys(state.stages).filter(k=>k.startsWith('provider:')&&k!=='provider:critical_review').length;
  // The existing review profile fits the remaining call/tool/token budget:
  // discovery + primary review (+ optional supplement discovery) + critical review.
  // Do not retry an interrupted/failed paid stage or extend a failed review.
  if(reviewTargets.length&&priorPaid<modelBudget.providerRequests&&!finalSaved.result.errors?.length){
   state.criticalReviewTargetIds=reviewTargets.map(t=>t.id);
   let reviewReport;
   try{
    reviewReport=await paid('critical_review',{destination:input.destination,startDate:input.startDate,endDate:input.endDate,candidates:reviewTargets},'review',[...finalSaved.result.cards,...(finalSaved.result.supplementalCandidates??[])].filter(c=>state.criticalReviewTargetIds.includes(c.id)));
   }catch(e){
    requireCheckpoint();
    state.criticalReview={status:'failed',code:codeOf(e),targetCount:reviewTargets.length};
   }
   if(reviewReport){
    const applied=applyCriticalReview(finalSaved,reviewTargets,reviewReport);
    finalSaved=applied.saved;
    repairedIds=reviewTargets.map(t=>t.id);
    state.criticalReview={status:'review_observations_received',targetCount:reviewTargets.length,findings:applied.findings,rejected:applied.rejected};
    result=await stage('reconcile_targeted_review',()=>reconcile(finalSaved,finalInspection));
   }
  }else{
   state.criticalReview={status:reviewTargets.length?'existing_budget_or_review_failure':'no_date_window_targets',targetCount:reviewTargets.length};
  }
  const targets=criticalInspectionTargets(finalSaved,finalInspection,criticalFieldDiagnostics(finalSaved,finalInspection,result,hosts),hosts,repairedIds);
  const remaining=sourceBudget-finalInspection.sourceRequests;
  if(targets.length&&Number.isSafeInteger(remaining)&&remaining>0){
   const extra=await inspectionStage('inspect_critical',finalSaved,{hosts,maxPages:remaining,onlyUrls:targets.map(t=>t.url)});
   finalInspection={...finalInspection,pages:[...finalInspection.pages,...extra.pages],skipped:[...(finalInspection.skipped??[]),...(extra.skipped??[])].filter(s=>!extra.pages.some(p=>p.url===s.url)),sourceRequests:finalInspection.sourceRequests+extra.sourceRequests};
   result=await stage('reconcile_critical',()=>reconcile(finalSaved,finalInspection));
   state.criticalInspection={status:'attempted',targetCount:targets.length,sourceRequests:extra.sourceRequests,unattemptedTargets:targets.filter(t=>!extra.pages.some(p=>p.url===t.url)).length};
  }else{
   state.criticalInspection={status:targets.length?'existing_budget_exhausted':'no_unread_attributed_sources',targetCount:targets.length,sourceRequests:0,unattemptedTargets:targets.length};
  }
  if(replayOrder&&replayIndex!==replayOrder.length)refuseReplay();
  state.criticalFields=criticalFieldDiagnostics(finalSaved,finalInspection,result,hosts);
  state.finalVerification=finalVerificationAudit(result,{inspection:finalInspection,registry:state.sourceRegistry,destination:input.destination,hosts});
  const sourceCoverage=journeySourceCoverage(state);
  state.result=sourceCoverage?{...result,sourceCoverage}:result;state.status='completed';await persist();
  return state.result;
 }catch(e){
  state.status='blocked';state.code=codeOf(e);
  if(!checkpointFailed&&!replayFailure){await persist()}
  requireCheckpoint();throw e;
 }
}
