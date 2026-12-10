import {structuredDiscoveryIdentity,MODEL_FIRST_VISIT_VERSION,MODEL_FIRST_SCHEDULE_VERSION} from './research-model-first-definition.mjs';
import {validateResearchStrategy,validateModelFirstIdentity} from './generation-journey-policy.mjs';
import {modelPlanningAvailability} from './model-planning-availability.mjs';
import {retainedScheduleHints} from './research-model-schedule-proposals.mjs';
import {modelFirstVisitServices} from './research-model-first-visit-services.mjs';
import {primaryTraceContext,initialCandidateAudit} from './generation-candidate-audit.mjs';
import {validateModelBudgetProfile,candidateBudget} from './research-model-budget.mjs';
import {randomUUID} from 'node:crypto';
import {readGenerationStatus} from './generation-job-status.mjs';
import {restoreDurableDraft} from './generation-durable-coordinator.mjs';
import {createReplacementRouteSession} from './alternative-route-evaluation.mjs';
import {runFocusedReplacementResearch} from './replacement-discovery.mjs';
import {discoverFocusedTarget,discoverFocusedGap,needsFocusedReplacement} from './generation-focused-replacement.mjs';
import {captureReplacementPlaces,replacementRouteList,reviewedConflict} from './generation-replacement-routes.mjs';
import {captureDraftRouteHints,retainDraftRouteHints,replacementContextFromHints} from './generation-route-hints.mjs';
import {draftOriginalPlaces,attachDraftOriginalPlaces} from './generation-original-places.mjs';
import {prepareGeneratedPlaces,currentPreparedPlaces,retainedPreparedPlaces,preparedRouteSelection} from './generation-prepared-places.mjs';
import {publishedAccessPoints} from './generation-published-access.mjs';
import {adminAuditProjection} from './generation-admin-audit.mjs';
import {modelEditContext,modelEditOperation,modelEditSearchTarget} from './model-edit-proposal.mjs';
import {previewPrivateEdit} from './private-edits.mjs';
import {replacementOptions,completionOptions,retimeReplacement} from './activity-replacement.mjs';
import {previewWalkingRepair,previewWalkingReorder} from './route-repair.mjs';
// Local-development generation coordinator. Durable attempt IDs prevent
// replay after a crash; route references remain ephemeral even with opt-in draft storage.
import {normalizeGeneration,assembleItinerary,GENERATION_LIMITS,summarizeItinerary} from './itinerary-planner.mjs';
import {newJourneyState,restorePolicyBoundJourneyState,runJourney,journeyBudget} from './research-journey.mjs';
import {sourceBudgetForTrip,validateSourceBudget} from './research-source-budget.mjs';
import {researchActivities} from './research-plan.mjs';
import {enrichResearch} from './research-enrich.mjs';
import {inspectSources} from './research-source-inspection.mjs';
import {reconcileEvidence,unifiedResearch} from './research-unified.mjs';
import {configuredIndexLookup} from './public-index.mjs';
import {discover} from './providers.mjs';
import {createRouteReviews,LONG_TRIP_ROUTE_BUDGET,ROUTE_REVIEW_LIMITS} from './route-review.mjs';
import {generationRouteReadiness,routeReadinessSummary} from './generation-route-readiness.mjs';
import {generationSourceRegistry,generationSourceSummary} from './generation-source-registry.mjs';
import {daylightPlanCount} from './research-daylight-access.mjs';
import {entranceSelectionAudit,entranceRouteSummary} from './generation-entrance-readiness.mjs';
import {generationScheduleGate,scheduleGateSummary} from './generation-schedule-gate.mjs';
import {generationVerificationContext,generationSourceReadiness,sourceReadinessSummary} from './generation-source-readiness.mjs';
const fail=(code,status=409)=>Object.assign(Error(code),{code,status});
function chooseOfferedReplacement(candidates,start,records,preferences,target){
 if(start===undefined)return candidates[0];
 const exact=candidates.find(c=>c.start===start);
 if(exact)return exact;
 for(const option of candidates){
  const adjusted=retimeReplacement(option,start,records,preferences,target);
  if(adjusted)return adjusted;
 }
 return null;
}
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
export function createItineraryGeneration({store,env=process.env,fetcher=fetch,clock=Date.now,researcher,route,recommendationGate,generationAudit,durableDrafts=false,journeyRunner=runJourney,fencedRecovery=false,journeyServices,focusedResearch=researcher?null:runFocusedReplacementResearch,preparePlaceSearch,exposePreparedPlaces=true,sourceBudgetOptions,modelBudgetProfile='legacy',researchStrategy='legacy',modelFirstVersion=MODEL_FIRST_VISIT_VERSION,modelEditProposer,modelEditResearch,longTripRouteBudget=modelBudgetProfile==='expanded_v1'?LONG_TRIP_ROUTE_BUDGET:undefined,placePreparationTimeoutMs=180000}={}){
 if(fencedRecovery&&(!durableDrafts||researcher||journeyRunner!==runJourney)){throw fail('GENERATION_RECOVERY_DISABLED',503)}
 if(!Number.isSafeInteger(placePreparationTimeoutMs)||placePreparationTimeoutMs<=0||placePreparationTimeoutMs>2147483647){throw fail('GENERATION_PLACE_TIMEOUT_INVALID',503)}
 const budgetOptions=Object.freeze({...sourceBudgetOptions});
 validateModelBudgetProfile(modelBudgetProfile);
 validateResearchStrategy(researchStrategy);
 if(researchStrategy==='model_first'&&(!fencedRecovery||!durableDrafts||researcher||journeyRunner!==runJourney))throw fail('MODEL_FIRST_REQUIRES_DURABLE_RECOVERY',503);
 const modelFirstModel=researchStrategy==='model_first'?validateModelFirstIdentity(researchStrategy,env.OPENAI_MODEL??''):undefined;
 if(modelFirstVersion!==MODEL_FIRST_VISIT_VERSION&&(modelFirstVersion!==MODEL_FIRST_SCHEDULE_VERSION||researchStrategy!=='model_first'||typeof journeyServices?.discoverStructured!=='function'))throw fail('MODEL_FIRST_SCHEDULE_FIXTURE_REQUIRED',503);
 const modelFirstDefinition=researchStrategy==='model_first'?structuredDiscoveryIdentity(modelFirstVersion):undefined;
 const policyOptions={modelBudgetProfile,researchStrategy,modelFirstModel,modelFirstDefinition};
 const drafts=new Map();let busy=false,reviews,activeRequestId=null;
 // Construct the review service only when reviewing a generated itinerary.
 // Independent discovery endpoints must never access the trip store.
 const draftForTrip=id=>[...drafts.values()].find(d=>d.preview.trip.id===id&&!d.approved&&d.expiresAt>clock());
 const routeHints=id=>{
  const d=draftForTrip(id);
  return d?retainDraftRouteHints(d.routeHints,d.preview,clock()):null;
 };
 const routeReviews=()=>reviews??=createRouteReviews({clock,longTripBudget:longTripRouteBudget,...(route?{route}:{}),listConfirmedPlaces:id=>routeHints(id)?.places??[],listTransportChoices:id=>routeHints(id)?.choices??[]});
 const prune=()=>{for(const [id,d] of drafts)if(d.expiresAt<=clock())drafts.delete(id)};
 function get(id){
  prune();
  if(!uuid(id))throw fail('GENERATION_ID_INVALID',400);
  const cached=drafts.get(id);
  if(!durableDrafts){
   if(!cached)throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
   return cached;
  }
  const stored=store.readGenerationDraft(id);
  if(stored){
   if(cached?.snapshotFingerprint===stored.snapshotFingerprint)return cached;
   const d=restoreDurableDraft(stored,{env});
   drafts.set(id,d);return d;
  }
  if(cached?.approved&&store.readGenerationJob(id)?.status==='saved')return cached;
  drafts.delete(id);throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
 }
 function ensureCurrent(d){
  if(durableDrafts&&get(d.requestId)!==d)throw fail('GENERATION_EDIT_STALE');
 }
 function recheck(d){
  if(!recommendationGate||d.approved)return;
  const ids=new Set(d.preview.trip.days.flatMap(day=>day.activities.filter(a=>!a.bookingKey&&a.provenance!=='user_added').map(a=>a.id)));
  if(d.records.some(c=>ids.has(c.id)&&recommendationGate.research(c)==='excluded'))throw fail('GENERATION_RECOMMENDATION_REVIEW_REQUIRED');
 }
 // The model also exposes unscheduled candidate names and sources. Filter
 // those at read time, without changing the reviewed trip or its revision.
 function visiblePreview(d){
  if(!recommendationGate||d.approved)return d.preview;
  const visible=d.records.filter(c=>recommendationGate.research(c)!=='excluded');
  if(visible.length===d.records.length)return d.preview;
  const ids=new Set(visible.map(c=>c.id));
  return summarizeItinerary(d.preview.trip,visible,d.preferences,d.preview.withheld.filter(w=>ids.has(w.activityId)));
 }
 // Internal counts; the admin projection is never part of traveler output.
 function draftAudit(d,preview){
  return {sourceRegistry:generationSourceSummary(d.sourceRegistryStatus,d.sourceCoverage),daylight:daylightPlanCount(d.records,preview.trip),scheduleGate:scheduleGateSummary(generationScheduleGate(preview.trip,d.records)),sourceReadiness:sourceReadinessSummary(generationSourceReadiness(preview.trip,d.records,d.verificationContext)),routeReadiness:null,entranceRoute:null};
 }
 function publishAudit(d){
  if(!generationAudit)return;
  try{
   const a=draftAudit(d,d.preview),r=d.routeAudit;
   if(r?.revision===d.preview.trip.revision&&r.expiresAt>clock())Object.assign(a,{routeReadiness:r.routeReadiness,entranceRoute:r.entranceRoute});
   generationAudit.publish({sampleId:d.auditSampleId,createdAt:d.auditCreatedAt,audit:adminAuditProjection(d.preview.trip.id,d.preview.trip.revision,d.expiresAt,a),approved:d.approved,reviewed:d.auditRouteReviewed===true,routeExpiresAt:r?.expiresAt??null});
  }catch{generationAudit.measurementFailed();}
 }
 const originalPlaces=(d,preview)=>draftOriginalPlaces(preview,d.records.filter(c=>recommendationGate?.research(c)!=='excluded'),d.verificationContext?.registry);
 const accessFor=(d,preview)=>publishedAccessPoints(preview,d.records,d.verificationContext);
 const preparedFor=(d,preview)=>currentPreparedPlaces(preview,originalPlaces(d,preview),d.preparedPlaces);
 const output=d=>{
  const preview=visiblePreview(d),preparedPlaces=d.approved||!exposePreparedPlaces?[]:preparedFor(d,preview);
  return {...preview,...(preparedPlaces.length?{preparedPlaces}:{}),requestId:d.requestId,expiresAt:new Date(d.expiresAt).toISOString(),researchBudget:journeyBudget(d),...(d.approved?{status:'itinerary_saved',savedTripId:d.preview.trip.id,canApprove:false}: {})};
 };
 // Only alternatives explicitly produced by the research reconciliation
 // stage; never promote the withheld list or a private activity into a card.
 function alternatives(d){
  const scheduled=d.preview.trip.days.flatMap(day=>day.activities);
  const ids=new Set(scheduled.map(a=>a.id));
  const norm=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const identities=new Set(scheduled.map(a=>JSON.stringify([norm(a.title),norm(a.place)])));
  const days=new Set(d.preview.trip.days.map(day=>day.date));
  const records=new Map(d.records.map(c=>[c.id,c]));
  const cards=[],seen=new Set();
  for(const a of d.alternatives){
   const c=records.get(a?.activityId);
   if(!c||a.status!=='conditional_alternative'||a.scheduleConfirmed!==false||ids.has(c.id)||seen.has(c.id)||a.name!==c.name||a.place!==c.place||c.sourceReview?.identityReviewRequired||c.sourceReview?.conflicts?.length||!Array.isArray(a.dates)||!Array.isArray(c.directCandidateDates)||!Array.isArray(c.issues)||!c.issues.includes(a.reason))continue;
   if(identities.has(JSON.stringify([norm(c.name),norm(c.place)])))continue;
   const dates=[...new Set(a.dates.filter(date=>days.has(date)&&c.directCandidateDates.includes(date)&&!c.sourceReview?.excludedDates?.includes(date)))].sort();
   const sourceUrls=[...new Set((Array.isArray(c.fields)?c.fields:[]).map(f=>{
    try{const u=new URL(f.url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash?u.href:null}catch{return null}
   }).filter(Boolean))].slice(0,12);
   if(!dates.length||!sourceUrls.length||recommendationGate?.research(c)==='excluded')continue;
   seen.add(c.id);cards.push({activityId:c.id,name:c.name,place:c.place,dates,reason:a.reason,sourceUrls,status:'conditional_alternative',scheduleConfirmed:false,availabilityConfirmed:false,canApprove:false});
   if(cards.length>=6)break;
  }
  return {status:'conditional_alternatives',cards,canApprove:false,bookingExecuted:false,note:'بدائل بحثية مشروطة تحتاج تحققًا مستقلاً من الملاءمة والتوفر وساعات العمل والتنقل؛ لا تعديل للجدول أو الحجز.'};
 }
 function visibleRecords(d){return recommendationGate?d.records.filter(c=>recommendationGate.research(c)!=='excluded'):d.records}
 function prepareReplacement(d,activityId,records){
  return replacementOptions(d.preview.trip,activityId,records,d.preferences,{now:clock(),reserve:GENERATION_LIMITS.transferReserveMinutes,rest:GENERATION_LIMITS.restMinutes,fixedCandidateIds:d.fixedCandidateIds,includeAll:true,allPlacements:true});
 }
 function assertReplacementCurrent(d,previous,context,activeContext){
  if(d.expiresAt<=clock()||drafts.get(d.requestId)!==d)throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
  if(d.approved||d.preview!==previous||d.replacementPlaces!==context||activeContext?.expiresAt<=clock())throw fail('GENERATION_EDIT_STALE');
  ensureCurrent(d);recheck(d);
 }
 async function listReplacements(d,prepared,records){
  const previous=d.preview,context=d.replacementPlaces,now=clock();
  const activeContext=context?.expiresAt>now?context:null;
  const current=()=>d.expiresAt>clock()&&drafts.get(d.requestId)===d&&!d.approved&&d.preview===previous&&d.replacementPlaces===context&&(!activeContext||activeContext.expiresAt>clock());
  const services={now,route,env,fetcher,rest:GENERATION_LIMITS.restMinutes,session:createReplacementRouteSession({route,env,fetcher,clock:()=>now})};
  const compare=(p,rs)=>replacementRouteList(previous,p,rs,d.preferences,activeContext,services);
  let result=await compare(prepared,records);
  assertReplacementCurrent(d,previous,context,activeContext);
  if(needsFocusedReplacement(result)){
   await discoverFocusedGap(d,prepared,{research:focusedResearch,current,env,fetcher,clock,rest:GENERATION_LIMITS.restMinutes,reserve:GENERATION_LIMITS.transferReserveMinutes,...(durableDrafts?{claimAttempt:store.claimGenerationFocusedGap,checkpointResult:store.checkpointGenerationFocusedResult}:{})});
   assertReplacementCurrent(d,previous,context,activeContext);
   const updated=visibleRecords(d);
   if(updated.some(c=>!records.includes(c))){
    records=updated;
    result=await compare(prepareReplacement(d,prepared.replaced.activityId,records),records);
    assertReplacementCurrent(d,previous,context,activeContext);
   }
  }
  if(recommendationGate)result.options=result.options.filter(o=>recommendationGate.research(records.find(c=>c.id===o.candidateId))!=='excluded');
  d.replacementChecks??=new Map();
  const conflicts=new Set(result.options.filter(o=>['day_route_conflict','local_route_conflict'].includes(o.routeCheck.status)).map(o=>o.candidateId));
  const offered=new Map(result.options.map(o=>[o.candidateId,o.start]));
  d.replacementChecks.set(prepared.replaced.activityId,{revision:previous.trip.revision,expiresAt:Math.min(d.expiresAt,activeContext?.expiresAt??Infinity,clock()+ROUTE_REVIEW_LIMITS.ttlMinutes*60000),conflicts,offered});
  return result;
 }
 const proposal=d=>({baseRevision:d.preview.trip.revision,next:d.preview.trip,issues:d.preview.issues,affected:d.preview.trip.days.map(x=>x.id)});
 function journeyConfiguration(input){
  const hosts=(env.RIHLA_GENERATION_HOSTS??'').split(',').map(s=>s.trim()).filter(Boolean);
  return {hosts,configuration:generationSourceRegistry(input.destination,env)};
 }
 function configuredJourney(normalized,progress,results){
  const input=normalized.discoveryInput;
  const modelAvailability=modelFirstVersion===MODEL_FIRST_SCHEDULE_VERSION?modelPlanningAvailability(normalized):undefined;
  const {hosts,configuration}=journeyConfiguration(input);
  const sourceBudget=sourceBudgetForTrip(input,budgetOptions);
  const state=progress?restorePolicyBoundJourneyState(input,hosts,configuration.registry,progress,results,sourceBudget,{...policyOptions,modelAvailability}):newJourneyState(input,hosts,clock(),sourceBudget,modelBudgetProfile,researchStrategy);
  if(modelFirstModel!==undefined)state.modelFirstModel=modelFirstModel;
  if(modelFirstDefinition!==undefined)state.modelFirstDefinition=modelFirstDefinition;
  if(modelAvailability!==undefined)state.modelAvailability=modelAvailability;
  state.sourceRegistry=configuration.registry;
  return {state,configuration};
 }
 async function live(input,requestId,onComplete,executionToken=null,recovered=undefined){
  const {state,configuration}=recovered??configuredJourney(input,null,{});
  const baseServices={validate:x=>x,discover,extract:researchActivities,enrich:enrichResearch,inspect:inspectSources,reconcile:reconcileEvidence,supplement:unifiedResearch,lookupIndex:configuredIndexLookup(env)};
  const services={...(researchStrategy==='model_first'?modelFirstVisitServices(baseServices):baseServices),...journeyServices};
  // Persist terminal progress together with the organized draft, not before it.
  const resultWithContext=result=>({...result,sourceBudget:state.sourceBudget,modelBudgetProfile:state.modelBudgetProfile,sourceRegistryStatus:configuration.status,verificationContext:generationVerificationContext(state),...primaryTraceContext(state),...(modelFirstVersion===MODEL_FIRST_SCHEDULE_VERSION?{modelScheduleHints:retainedScheduleHints(state,result.activities)}:{})});
  const save=durableDrafts?checkpoint=>{
   if(checkpoint.status==='completed')return onComplete(resultWithContext(checkpoint.result),checkpoint);
   if(executionToken!==null){return store.checkpointGenerationProgress(requestId,checkpoint,{captureDiscovery:true,executionToken})}
   return store.checkpointGenerationProgress(requestId,checkpoint,{captureDiscovery:journeyRunner===runJourney});
  }:()=>{};
  const result=await journeyRunner(state,{services,save,env:modelFirstModel===undefined?env:{...env,OPENAI_MODEL:modelFirstModel},fetcher});
  return resultWithContext(result);
 }
 function buildDraft(input,normalized,rawResult){
  const result=recommendationGate&&Array.isArray(rawResult?.activities)?{...rawResult,activities:rawResult.activities.filter(c=>recommendationGate.research(c)!=='excluded')}:rawResult;
  const preview=assembleItinerary(input,result,{modelBudgetProfile,modelScheduleHints:modelFirstVersion===MODEL_FIRST_SCHEDULE_VERSION?rawResult.modelScheduleHints:undefined});
  const initialAudit=initialCandidateAudit(rawResult,result,preview);
  return {...(initialAudit?{initialCandidateAudit:initialAudit}:{}),requestId:input.requestId,auditSampleId:randomUUID(),auditCreatedAt:clock(),normalized,preview,discoveryInput:input.discoveryInput,records:result.activities,sourceBudget:validateSourceBudget(result.sourceBudget),modelBudgetProfile,sourceRegistryStatus:result.sourceRegistryStatus,sourceCoverage:result.sourceCoverage,verificationContext:result.verificationContext,alternatives:Array.isArray(result.alternatives)?structuredClone(result.alternatives.slice(0,candidateBudget(modelBudgetProfile).total)):[],fixedCandidateIds:(result.preview?.trip?.days??[]).flatMap(day=>(day.activities??[]).filter(a=>a.fixed).map(a=>a.id)),preferences:input.preferences,pendingEdit:null,pendingRepair:null,expiresAt:clock()+GENERATION_LIMITS.ttlMinutes*60000,approved:false};
 }
 function persistDurableDraft(d,terminalProgress,executionToken=null){
  const saved=store.completeGenerationJob(d.requestId,{tripId:d.preview.trip.id,revision:d.preview.trip.revision,expiresAt:d.expiresAt,draft:d,...(terminalProgress?{terminalProgress}:{}),...(executionToken===null?{}:{executionToken})});
  d.snapshotFingerprint=saved.snapshotFingerprint;
 }
 function persistDraft(d){
  if(durableDrafts)persistDurableDraft(d);
  else store.finishGeneration(d.requestId,'draft_ready');
 }
 function finishFailedExecution(id,executionToken){
  if(durableDrafts&&store.readGenerationJob(id)?.status!=='started'){return}
  if(executionToken===null){store.finishGeneration(id,'blocked');return}
  try{store.finishGeneration(id,'blocked',executionToken)}
  catch(e){if(e?.code!=='GENERATION_LEDGER_CONFLICT'){throw e}}
 }
 async function executeResearch(input,normalized,executionToken,recovered){
  busy=true;activeRequestId=input.requestId;
  try{
   let completed;
   const rawResult=researcher?await researcher(input.discoveryInput):await live(input,input.requestId,(result,terminal)=>{
    const draft=buildDraft(input,normalized,result);
    if(executionToken!==null){persistDurableDraft(draft,terminal,executionToken);completed=draft;return}
    persistDurableDraft(draft,terminal);completed=draft;
   },executionToken,recovered);
   if(executionToken!==null&&!completed){throw fail('GENERATION_PROGRESS_INVALID')}
   const d=completed??buildDraft(input,normalized,rawResult);
   if(!completed)persistDraft(d);
   drafts.set(input.requestId,d);publishAudit(d);return d;
  }catch(e){
   finishFailedExecution(input.requestId,executionToken);
   throw e;
  }
  finally{busy=false;activeRequestId=null}
 }
 // Preparation runs after the research lock is released and the draft is
 // published. A delayed result never replaces a newer or approved draft.
 async function executeClaimed(input,normalized,executionToken=null,recovered=undefined){
  const d=await executeResearch(input,normalized,executionToken,recovered);
  if(typeof preparePlaceSearch!=='function'||recovered!==undefined||!d.preview.routeReviewAvailable)return output(d);
  if(d.approved||get(d.requestId)!==d)return output(get(d.requestId));
  d.placeReads=new Map();
  d.preparedPlaces=[];
  d.initialPreparation=completeInitialPreparation(d);
  try{return await d.initialPreparation}
  finally{delete d.initialPreparation}
 }
 async function completeInitialPreparation(d){
  try{
   return await api.refreshPreparedPlaces(d.requestId);
  }catch(e){
   // A separately published draft must survive a discarded preparation.
   if(!['GENERATION_EDIT_STALE','GENERATION_DRAFT_UNAVAILABLE','GENERATION_PLACE_PREPARATION_UNAVAILABLE','GENERATION_PLACE_PREPARATION_INVALID'].includes(e?.code))throw e;
   const latest=get(d.requestId);recheck(latest);return output(latest);
  }
 }
 function requireQueue(){
  if(!durableDrafts||typeof store.takeGenerationQueue!=='function')throw fail('GENERATION_QUEUE_DISABLED',503);
  if(!researcher&&env.RIHLA_GENERATION_ENABLED!=='1')throw fail('GENERATION_DISABLED',503);
 }
 function requireFencedRecovery(){
  requireQueue();
  if(!fencedRecovery||['takeGenerationExecution','readGenerationRecoverySnapshot','claimGenerationRecovery'].some(name=>typeof store[name]!=='function')){throw fail('GENERATION_RECOVERY_DISABLED',503)}
 }
 function jobStatus(id){
  const status=readGenerationStatus(store,id);
  if(status?.status==='unknown_outcome'&&activeRequestId===id&&store.readGenerationJob(id)?.status==='started')return {requestId:id,status:'running'};
  return status;
 }
 async function modelAdditionSearch(d,operation,previous,pending,repair){
  if(!durableDrafts||typeof modelEditResearch!=='function')throw fail('MODEL_EDIT_RESEARCH_DISABLED',503);
  const target=modelEditSearchTarget(previous.trip,d.preferences,d.discoveryInput,operation,clock());
  if(!target||!d.verificationContext?.hosts?.size)throw fail('MODEL_EDIT_SEARCH_UNAVAILABLE');
  const current=()=>d.expiresAt>clock()&&get(d.requestId)===d&&!d.approved&&d.preview===previous&&d.pendingEdit===pending&&d.pendingRepair===repair;
  await discoverFocusedTarget(d,target,{research:modelEditResearch,current,clock,env:Object.freeze({}),fetcher:async()=>{throw new Error('MODEL_EDIT_FIXTURE_NETWORK_DISABLED')},claimAttempt:store.claimGenerationFocusedGap,checkpointResult:store.checkpointGenerationFocusedResult});
  if(!current())throw fail('GENERATION_EDIT_STALE');
  recheck(d);
  const listing=api.editPreview(d.requestId,{kind:'completion-options',baseRevision:previous.trip.revision,dayId:operation.dayId});
  // The durable claim may already have run before a restart. Reuse reviewed
  // evidence without claiming that every candidate came from this search.
  const end=operation.gapStart+target.gap.availableMinutes;
  const options=listing.options.filter(o=>o.kind==='insert'&&o.start>=operation.gapStart&&o.start+o.duration<=end);
  return {status:'model_edit_search_review',baseRevision:previous.trip.revision,dayId:operation.dayId,options,saved:false,canApprove:false,availabilityConfirmed:false,searchGoalMatchConfirmed:false};
 }
 const api={
  acceptQueued(raw){
   requireQueue();
   store.acceptGenerationQueue(raw);
   return jobStatus(raw.requestId);
  },
  jobStatus(id){requireQueue();return jobStatus(id)},
  async runQueued(id){
   requireQueue();prune();
   if(busy||drafts.size>=GENERATION_LIMITS.maxDrafts)throw fail('GENERATION_BUSY',429);
   if(fencedRecovery){
    requireFencedRecovery();
    const claimed=store.takeGenerationExecution(id);
    return claimed?executeClaimed(claimed.input,JSON.stringify(claimed.input),claimed.executionToken):null;
   }
   const input=store.takeGenerationQueue(id);
   if(!input)return null;
   return executeClaimed(input,JSON.stringify(input));
  },
  // Trusted worker entry only; no HTTP route or automatic adoption is enabled.
  canResumeQueued(id){
   try{
    requireFencedRecovery();
    const snapshot=store.readGenerationRecoverySnapshot(id);
    if(!snapshot){return false}
    configuredJourney(snapshot.input,snapshot.progress,snapshot.results);
    return true;
   }catch{return false}
  },
  async resumeQueued(id){
   requireFencedRecovery();prune();
   if(busy||drafts.size>=GENERATION_LIMITS.maxDrafts){throw fail('GENERATION_BUSY',429)}
   const snapshot=store.readGenerationRecoverySnapshot(id);
   if(!snapshot){return null}
   const recovered=configuredJourney(snapshot.input,snapshot.progress,snapshot.results);
   const claimed=store.claimGenerationRecovery(id,snapshot.claim);
   if(!claimed){return null}
   return executeClaimed(claimed.input,JSON.stringify(claimed.input),claimed.executionToken,recovered);
  },
  async generate(raw){
   if(!researcher&&env.RIHLA_GENERATION_ENABLED!=='1')throw fail('GENERATION_DISABLED',503);
   const input=normalizeGeneration(raw,{now:clock()});prune();
   const cached=drafts.get(input.requestId),normalized=JSON.stringify(input);
   if(durableDrafts&&store.readGenerationJob(input.requestId)){
    const prior=store.claimGenerationJob(input.requestId,normalized);
    if(prior.created||(!prior.job.draftTripId&&!(cached?.approved&&prior.job.status==='saved')))throw fail('GENERATION_ATTEMPT_ALREADY_RECORDED');
    await api.waitForPreparation(input.requestId);
    const d=get(input.requestId);recheck(d);return output(d);
   }
   if(durableDrafts&&cached)throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
   if(cached){
    if(cached.normalized!==normalized){throw fail('GENERATION_REQUEST_ID_REUSED')}
    await api.waitForPreparation(input.requestId);
    const d=get(input.requestId);recheck(d);return output(d);
   }
   if(busy||drafts.size>=GENERATION_LIMITS.maxDrafts)throw fail('GENERATION_BUSY',429);
   // Claim atomically in SQLite before invoking any provider.
   const claimed=durableDrafts?store.claimGenerationJob(input.requestId,normalized).created:store.claimGeneration(input.requestId,clock());
   if(!claimed)throw fail('GENERATION_ATTEMPT_ALREADY_RECORDED');
   return executeClaimed(input,normalized);
  },
  // HTTP readers share an existing preparation; they never start a search.
  async waitForPreparation(id){
   const d=get(id);recheck(d);
   if(d.initialPreparation)await d.initialPreparation;
  },
  read(id){const d=get(id);recheck(d);return output(d)},
  audit(id){
   const d=get(id);recheck(d);const preview=visiblePreview(d),audit=draftAudit(d,preview),r=d.routeAudit;
   if(r?.revision===preview.trip.revision&&r.expiresAt>clock())Object.assign(audit,{routeReadiness:r.routeReadiness,entranceRoute:r.entranceRoute});
   return audit;
  },
  alternatives(id){const d=get(id);if(d.approved)throw fail('GENERATION_ALREADY_SAVED');recheck(d);return alternatives(d)},
  // Internal only: an injected synthetic proposer cannot write or approve.
  async modelEditPreview(id,raw){
   if(typeof modelEditProposer!=='function')throw fail('MODEL_EDIT_DISABLED',503);
   const d=get(id);
   if(d.approved){throw fail('GENERATION_ALREADY_SAVED')}
   recheck(d);
   if(d.modelEditInFlight)throw fail('GENERATION_BUSY',429);
   const previous=d.preview,pending=d.pendingEdit,repair=d.pendingRepair;
   const context=modelEditContext(previous.trip,visibleRecords(d),d.preferences,raw);
   d.modelEditInFlight=true;
   try{
    const answer=await modelEditProposer(context);
    if(get(id)!==d||d.approved||d.preview!==previous||d.pendingEdit!==pending||d.pendingRepair!==repair)throw fail('GENERATION_EDIT_STALE');
    recheck(d);
    const operation=modelEditOperation(previous.trip,answer,visibleRecords(d));
    if(operation===null)return {status:'model_edit_needs_input',baseRevision:previous.trip.revision,saved:false,canApprove:false};
    if(operation.kind==='discover-addition')return await modelAdditionSearch(d,operation,previous,pending,repair);
    return api.editPreview(id,operation);
   }finally{d.modelEditInFlight=false}
  },
  editPreview(id,raw){
   const d=get(id);if(d.approved)throw fail('GENERATION_ALREADY_SAVED');recheck(d);
   const records=visibleRecords(d);
   if(raw?.kind==='completion-options'||raw?.kind==='complete-day'){
    const listing=raw.kind==='completion-options',keys=listing?['kind','baseRevision','dayId']:['kind','baseRevision','dayId','candidateId'];
    if(raw.baseRevision!==d.preview.trip.revision||Object.keys(raw).length!==keys.length||Object.keys(raw).some(k=>!keys.includes(k))||typeof raw.dayId!=='string'||(!listing&&typeof raw.candidateId!=='string'))throw fail('EDIT_INPUT_INVALID',400);
    const result=completionOptions(d.preview.trip,raw.dayId,records,d.preferences,{now:clock(),reserve:GENERATION_LIMITS.transferReserveMinutes,rest:GENERATION_LIMITS.restMinutes,fixedCandidateIds:d.fixedCandidateIds});
    if(listing)return {...result,status:'completion_options',baseRevision:d.preview.trip.revision,options:result.options.map(({proposal,...card})=>card)};
    const chosen=result.options.find(c=>c.candidateId===raw.candidateId);
    if(!chosen)throw fail('EDIT_COMPLETION_UNAVAILABLE');
    const editId=randomUUID(),{proposal,...candidate}=chosen;
    d.pendingEdit={id:editId,proposal,candidateId:chosen.candidateId};
    return {status:'completion_preview',editId,baseRevision:proposal.baseRevision,proposal,candidate,affectedDays:proposal.affected,canApprove:false,saved:false,routeReviewRequired:true,note:result.note};
   }
   if(raw?.kind==='replacement-options'||raw?.kind==='replace'){
    const listing=raw.kind==='replacement-options',keys=listing?['kind','baseRevision','activityId']:['kind','baseRevision','activityId','candidateId'];
    if(raw.baseRevision!==d.preview.trip.revision||Object.keys(raw).length!==keys.length||Object.keys(raw).some(k=>!keys.includes(k))||typeof raw.activityId!=='string'||(!listing&&typeof raw.candidateId!=='string'))throw fail('EDIT_INPUT_INVALID',400);
    const result=prepareReplacement(d,raw.activityId,records);
    if(listing)return listReplacements(d,result,records);
    if(reviewedConflict(d.replacementChecks,raw.activityId,raw.candidateId,d.preview.trip.revision,clock()))throw fail('EDIT_REPLACEMENT_ROUTE_CONFLICT');
    const candidates=result.options.filter(c=>c.candidateId===raw.candidateId);
    if(!candidates.length)throw fail('EDIT_REPLACEMENT_UNAVAILABLE');
    const prior=d.replacementChecks?.get(raw.activityId);
    const offered=prior?.revision===d.preview.trip.revision?prior.offered.get(raw.candidateId):undefined;
    if(offered!==undefined&&offered!==candidates[0].start&&prior.expiresAt<=clock())throw fail('EDIT_REPLACEMENT_UNAVAILABLE');
    const chosen=chooseOfferedReplacement(candidates,offered,records,d.preferences,result.replaced.start);
    if(!chosen)throw fail('EDIT_REPLACEMENT_UNAVAILABLE');
    const editId=randomUUID();
    d.pendingEdit={id:editId,proposal:chosen.proposal,replacedId:raw.activityId,candidateId:chosen.candidateId};
    const {proposal,...candidate}=chosen;
    return {status:'replacement_preview',editId,baseRevision:proposal.baseRevision,proposal,replaced:result.replaced,candidate,affectedDays:proposal.affected,canApprove:false,saved:false,routeReviewRequired:true,note:result.note};
   }
   const preview=previewPrivateEdit(d.preview.trip,raw,{now:clock(),records,preferences:d.preferences});
   if(preview.status!=='edit_preview')return preview;
   const editId=randomUUID();d.pendingEdit={id:editId,proposal:preview.proposal};
   return {...preview,editId};
  },
  editAccept(id,raw){
   const d=get(id),pending=[d.pendingEdit,d.pendingRepair].find(p=>p?.id===raw?.editId);recheck(d);
   if(d.approved||!raw||Object.keys(raw).length!==2||!uuid(raw.editId)||raw.baseRevision!==d.preview.trip.revision||pending?.id!==raw.editId||pending.proposal.baseRevision!==d.preview.trip.revision)throw fail('GENERATION_EDIT_STALE');
   const trip={...pending.proposal.next,revision:d.preview.trip.revision+1};
   const scheduled=new Set(trip.days.flatMap(day=>day.activities.map(a=>a.id)));
   if(recommendationGate&&d.records.some(c=>scheduled.has(c.id)&&recommendationGate.research(c)==='excluded'))throw fail('GENERATION_RECOMMENDATION_REVIEW_REQUIRED');
   const withheld=d.preview.withheld.filter(w=>!scheduled.has(w.activityId));
   if(pending.replacedId&&d.records.some(c=>c.id===pending.replacedId))withheld.push({activityId:pending.replacedId,reason:'REPLACED_BY_TRAVELER'});
   const next=summarizeItinerary(trip,d.records,d.preferences,withheld);
   if(durableDrafts){
    const saved=store.updateGenerationDraft(id,raw.baseRevision,{...d,preview:next},d.snapshotFingerprint);
    d.snapshotFingerprint=saved.snapshotFingerprint;
   }
   d.preview=next;
   d.routeHints=retainDraftRouteHints(d.routeHints,d.preview,clock());
   if(d.preparedPlaces)d.preparedPlaces=retainedPreparedPlaces(d.preview,originalPlaces(d,d.preview),d.preparedPlaces);
   d.pendingEdit=null;d.pendingRepair=null;d.routeAudit=null;
   d.replacementPlaces=replacementContextFromHints(d.routeHints,d.preview);d.replacementChecks=null;d.auditRouteReviewed=false;publishAudit(d);
   return output(d);
  },
  template(id){
   const d=get(id);recheck(d);
   if(d.approved||!d.preview.routeReviewAvailable){throw fail('GENERATION_DRAFT_NOT_REVIEWABLE')}
   const template=routeReviews().template(d.preview.trip,proposal(d));
   return exposePreparedPlaces?attachDraftOriginalPlaces(template,preparedFor(d,visiblePreview(d))):template;
  },
  // Explicit internal continuation only. Restored drafts have no in-memory
  // search journal; never replay requests with unknown outcomes.
  async refreshPreparedPlaces(id){
   const d=get(id);recheck(d);
   if(d.approved||!d.preview.routeReviewAvailable||typeof preparePlaceSearch!=='function'||!Array.isArray(d.preparedPlaces)||!(d.placeReads instanceof Map))throw fail('GENERATION_PLACE_PREPARATION_UNAVAILABLE');
   if(d.preparingPlaces)throw fail('GENERATION_BUSY',429);
   const previous=d.preview,prior=d.preparedPlaces;
   d.preparingPlaces=true;
   try{
    const preview=visiblePreview(d);
    const result=await prepareGeneratedPlaces(preview,originalPlaces(d,preview),{search:preparePlaceSearch,env,fetcher,accessPoints:accessFor(d,preview),prior,reads:d.placeReads,registry:d.verificationContext?.registry,signal:AbortSignal.timeout(placePreparationTimeoutMs)});
    if(d.expiresAt<=clock()||drafts.get(id)!==d)throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
    if(d.approved||d.preview!==previous||d.preparedPlaces!==prior)throw fail('GENERATION_EDIT_STALE');
    ensureCurrent(d);recheck(d);
    d.preparedPlaces=result.stations;
    return output(d);
   }finally{d.preparingPlaces=false}
  },
  // Trusted internal preview entry, not a new HTTP operation. Never
  // consume route requests while one or more stations remain uncertain.
  async reviewPrepared(id){
   const d=get(id);recheck(d);
   if(d.approved||!d.preview.routeReviewAvailable)throw fail('GENERATION_DRAFT_NOT_REVIEWABLE');
   const preview=visiblePreview(d);
   const template=attachDraftOriginalPlaces(routeReviews().template(d.preview.trip,proposal(d)),preparedFor(d,preview));
   const {selection,missing}=preparedRouteSelection(template,accessFor(d,preview));
   if(!selection)return {status:'places_need_review',missing,canApprove:false};
   return api.review(id,selection);
  },
  async review(id,selection){
   const d=get(id);recheck(d);if(d.approved||!d.preview.routeReviewAvailable)throw fail('GENERATION_DRAFT_NOT_REVIEWABLE');
   const previous=d.preview;d.pendingRepair=null;d.routeAudit=null;d.replacementPlaces=null;d.replacementChecks=null;publishAudit(d);
   const entrances=entranceSelectionAudit(previous,d.records,selection);
   const r=await routeReviews().review(previous.trip,id,proposal(d),selection,{env,fetcher});
   if(d.expiresAt<=clock()||drafts.get(id)!==d)throw fail('GENERATION_DRAFT_UNAVAILABLE',404);
   if(d.approved||d.preview!==previous)throw fail('GENERATION_EDIT_STALE');
   ensureCurrent(d);recheck(d);
   d.replacementPlaces=captureReplacementPlaces(previous,selection,clock(),r);
   d.routeHints=captureDraftRouteHints(previous,selection,r,clock());
   const options={reserveMinutes:GENERATION_LIMITS.transferReserveMinutes,restMinutes:Math.max(GENERATION_LIMITS.restMinutes,d.preferences?.minGapMinutes??0)};
   const repair=previewWalkingRepair(previous.trip,r,selection,options)??previewWalkingReorder(previous.trip,r,selection,options);
   if(!repair){
    if(r.status!=='route_review_ready')return r;
    const audit=generationRouteReadiness(previous,r,clock());
    d.routeAudit={revision:previous.trip.revision,expiresAt:Date.parse(r.expiresAt),routeReadiness:routeReadinessSummary(audit),entranceRoute:entranceRouteSummary(entrances,audit)};
    d.auditRouteReviewed=true;publishAudit(d);
    return {...r,note:'راجعنا أوقات التنقل. لا يعني ذلك أن الأنشطة مفتوحة أو متاحة.'};
   }
   const editId=randomUUID();d.pendingRepair={id:editId,proposal:repair.proposal};
   return {...r,repair:{...repair,editId}};
  },
  approve(id,raw){
   const d=get(id);
   if(d.approved)throw fail('GENERATION_ALREADY_SAVED');recheck(d);
   if(!d.preview.routeReviewAvailable||!generationScheduleGate(d.preview.trip,d.records).canReviewRoute)throw fail('GENERATION_DRAFT_NOT_REVIEWABLE');
   if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==2||!uuid(raw.reviewId)||raw.acceptTentativeActivities!==true)throw fail('GENERATION_APPROVAL_REQUIRED',400);
   const r=routeReviews().approve(d.preview.trip,id,proposal(d),raw.reviewId,(t,rev,choices,_proposal,affected,confirmedPlaces)=>store.createGeneratedTrip(id,t,rev,choices,affected,confirmedPlaces,d.records,d.snapshotFingerprint));
   d.approved=true;d.placeReads?.clear();d.preparedPlaces=null;d.routeHints=null;d.pendingEdit=null;d.pendingRepair=null;d.routeAudit=null;d.replacementPlaces=null;d.replacementChecks=null;publishAudit(d);
   return {...r,status:'itinerary_saved',bookingExecuted:false,availabilityConfirmed:false,note:'حفظ شخصي للجدول بعد مراجعة النقل؛ لا تأكيد نشاط أو حجز. لم تحفظ أدلة المزود، وأعد مراجعة المسار عند الاستخدام.'};
  }
  };
 return api;
}
