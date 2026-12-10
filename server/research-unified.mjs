import {consultedWindowDecision} from './research-model-first-source-replay.mjs';
import {projectEligibleVisitEstimates} from './research-visit-eligibility.mjs';
import {modelVisitEstimateFields} from './research-model-visit-estimate.mjs';
import {prioritizeResearchCandidates} from './research-candidate-priority.mjs';
import {candidateBudget,reviewOperationBudget} from './research-model-budget.mjs';
import {activityIdentity} from './activity-identity.mjs';
import {extractActivityCardEvidence} from './activity-card-evidence.mjs';
import { attributeSourceFields } from './research-source-fields.mjs';
import { applyReview } from './research-enrich.mjs';
import { buildPreview, planningInput, evidenceSegments, normalizeActivities, validateDiscoveryCheckpoint } from './research-plan.mjs';
import { extractLocal } from './research-local.mjs';
import { research } from './validate.mjs';
import { discover } from './providers.mjs';
import { nextSupplementId,venueNeedsResolution } from './research-replay.mjs';
import {daylightAccessPlan,daylightPlanCount} from './research-daylight-access.mjs';

// Linear scan of line beginnings, not unbounded whitespace backtracking.
// Standalone Notes is treated conservatively as a non-evidence heading.
function hasTail(value){
 const lines=String(value??'').split('\n');
 for(const line of lines.slice(1)){
  const s=line.trimStart().toLowerCase();
  if(s.startsWith('if you want')||s.startsWith('important notes')||s.startsWith('ملاحظات مهمة')){
   return true;
  }
  if(s.startsWith('notes')){
   const rest=s.slice(5).trimStart();
   if(!rest||rest.startsWith('/')||rest.startsWith(':')){
    return true;
   }
  }
 }
 return false;
}
const key=c=>[c.name,c.place].map(s=>String(s??'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ')).join('|');
const fail=code=>Object.assign(new Error(code),{code});
const reason=e=>typeof e?.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'SUPPLEMENT_FAILED';
const active=f=>f.sourcePeriodYear===null;
const weekday=d=>new Date(d+'T12:00:00Z').getUTCDay();
const inputWithZone=(input,p)=>({...input,planning:p});

// A consolidated historical draft: source observations strengthen or restrict
// candidates, never certify publisher authority or actual availability.
function eligibleDaylightDates(plan,issues){
 return plan?.planningWindowBasis==='daylight_estimate'&&!issues.length?{eligibleDates:plan.calendar.eligibleDates}:{};
}
export function reconcileEvidence(saved,inspection,{activityPreferences=saved?.input?.activityPreferences,activityFacts=[]}={}){
 const input=research(saved?.input),p=planningInput(saved?.input?.planning);
 if(!p||!Array.isArray(saved?.result?.cards))throw fail('INVALID_SAVED_ENRICHMENT');
 const direct=attributeSourceFields(saved,inspection);
 const budget=candidateBudget(saved.modelBudgetProfile);
 const originals=saved.result.cards.slice(0,budget.primary);
 const supplementalCandidates=(saved.result.supplementalCandidates??[]).slice(0,budget.supplement);
 const cards=[...originals,...supplementalCandidates];
 const observations=cards.flatMap(c=>c.sourceReview?.observations??[]).filter(f=>!hasTail(f.evidence));
 const {reviewed,planningCards}=applyReview(cards,observations);
 const schedulable=[],blocked=new Map(),alternatives=[],activities=[];
 for(const c of reviewed){
  const f=direct.activities.find(x=>x.activityId===c.id),evidence=f?.fields??[];
  const fields=evidence.filter(active),historical=evidence.filter(x=>!active(x));
  const rules=fields.filter(x=>x.field==='weeklyRecurrence').map(x=>x.value);
  const ranges=fields.filter(x=>x.field==='dateRange').map(x=>x.value);
  const hours=fields.filter(x=>x.field==='openingHours').map(x=>x.value);
  const omitted=new Set([...(f?.excludedDates??[]),...(c.sourceReview?.excludedDates??[]),...(c.sourceReview?.conflicts??[])]);
  const consulted=consultedWindowDecision(c,inspection,input,saved.modelBudgetProfile);
  const allowed=d=>(!consulted||consulted.status==='SOURCE_WINDOW_SUPPORTED'&&d===consulted.date)&&!omitted.has(d)&&rules.every(r=>r.includes(weekday(d)))&&ranges.every(r=>d>=r.from&&d<=r.to);
  const identity=activityIdentity(c,inputWithZone(saved.input,p),inspection),issues=[];
  if(consulted&&consulted.status!=='SOURCE_WINDOW_SUPPORTED')issues.push(consulted.status);
  if(identity.issues.includes('STRUCTURED_SESSION_CLOSURE_REVIEW'))issues.push('STRUCTURED_SESSION_CLOSURE_REVIEW');
  if(identity.issues.includes('VENUE_POINT_CONFLICT')||identity.issues.includes('VENUE_LOCALITY_CONFLICT'))issues.push('VENUE_IDENTITY_REVIEW_REQUIRED');
  if(venueNeedsResolution(c.place))issues.push('VENUE_IDENTITY_REQUIRED');
  let plan=planningCards.find(x=>x.id===c.id);
  if(c.sourceReview.identityReviewRequired)issues.push('ACTIVITY_IDENTITY_REVIEW_REQUIRED');
  if(f?.conflictingFields?.length)issues.push('DIRECT_FIELD_CONFLICT');
  if(fields.some(x=>x.field==='placeAccess'&&x.value==='restricted_access_reported'))issues.push('ACCESS_PERMISSION_REVIEW_REQUIRED');
  if(c.sourceReview.conflicts.length)issues.push('REVIEW_DATE_CONFLICT');
  if(!plan&&!issues.length)plan=daylightAccessPlan(c,fields,{input,planning:p,registry:saved.sourceRegistry,allowed});
  if(plan&&!issues.length){
   const cal=plan.calendar;
   const dates=cal.eligibleDates.filter(d=>{
    if(!allowed(d))return false;
    const w=cal.dateWindows?.[d]??{start:cal.openingStart,end:cal.openingEnd};
    // A mismatched opening interval is not silently narrowed or extended.
    return (!consulted||w.start===consulted.start&&w.end===consulted.end)&&hours.every(h=>h.start===w.start&&h.end===w.end);
   });
   if(!dates.length)issues.push('DIRECT_SCHEDULE_CONTRADICTION');
   else {
    const windows=cal.dateWindows?Object.fromEntries(dates.map(d=>[d,cal.dateWindows[d]])):undefined;
    plan={...plan,calendar:{...cal,eligibleDates:dates,...(windows?{dateWindows:windows,openingStart:windows[dates[0]].start,openingEnd:windows[dates[0]].end}:{})}};
    schedulable.push({...plan,identity,fields:evidence});
   }
  }else if(!issues.length)issues.push('DATE_SPECIFIC_WINDOW_REQUIRED');
  if(issues.length)blocked.set(c.id,issues[0]);
  const candidateDates=(f?.candidateDates??[]).filter(allowed);
  if(issues.length&&candidateDates.length&&(!consulted||consulted.status==='SOURCE_WINDOW_SUPPORTED')&&!issues.includes('ACCESS_PERMISSION_REVIEW_REQUIRED')&&!c.sourceReview.identityReviewRequired&&!venueNeedsResolution(c.place)&&!f?.conflictingFields?.length)alternatives.push({activityId:c.id,name:c.name,place:c.place,dates:candidateDates,reason:issues[0],status:'conditional_alternative',scheduleConfirmed:false});
  const missing=new Set(['CURRENT_ORGANIZER_AUTHORITY','DATE_SPECIFIC_AVAILABILITY']);
  if(issues.includes('ACTIVITY_IDENTITY_REVIEW_REQUIRED'))missing.add('SPLIT_OR_IDENTIFY_ACTIVITY');
  if(!fields.some(x=>x.field==='openingHours'||x.field==='placeAccess'&&x.value==='public_access_reported'))missing.add('OPENING_HOURS_OR_ACCESS');
  if(fields.some(x=>x.field==='placeAccess'&&x.value==='public_access_reported')&&!fields.some(x=>x.field==='reportedAccessCoordinates'))missing.add('ACCESS_POINT');
  if(!fields.some(x=>x.field==='reportedPrice'))missing.add('PRICE_OR_FREE_ENTRY');
  if(!fields.some(x=>x.field==='bookingNote'))missing.add('BOOKING_REQUIREMENTS');
  if(venueNeedsResolution(c.place)||!fields.some(x=>x.field==='venue'))missing.add('VENUE');
  const planningWindows=!issues.length&&plan&&['range','weekly','daily','fixed'].includes(plan.calendar.type)?Object.fromEntries(plan.calendar.eligibleDates.map(d=>[d,plan.calendar.dateWindows?.[d]??{start:plan.calendar.openingStart,end:plan.calendar.openingEnd}])):{};
  const basis={};
  if(!issues.length&&plan?.planningWindowBasis)Object.assign(basis,{planningWindowBasis:plan.planningWindowBasis,planningEntrance:plan.planningEntrance});
  else if(!issues.length&&plan?.calendar.type==='fixed')Object.assign(basis,{planningWindowBasis:'fixed_session'});
  const reviewedDates=consulted?{eligibleDates:Object.keys(planningWindows)}:eligibleDaylightDates(plan,issues);
  activities.push({id:c.id,name:c.name,place:c.place,...(consulted?{sourceBasis:'consulted_url',consultedSourceDecision:consulted.status}:{}),identity,planningWindows,...basis,planningVisitMinutes:!issues.length&&plan&&['range','weekly','daily'].includes(plan.calendar.type)?plan.calendar.visitMinutes:null,status:issues.length?'pending':'tentative_review_window',directEvidenceCount:evidence.length,historicalEvidenceCount:historical.length,directCandidateDates:candidateDates,issues,missing:[...missing],fields:evidence,cardEvidence:extractActivityCardEvidence(c,inspection),sourceReview:{...c.sourceReview,...reviewedDates,excludedDates:[...omitted].sort((a,b)=>a.localeCompare(b))},canApprove:false});
 }
 const preview=buildPreview(schedulable,input,p,{activityPreferences,activityFacts});
 if(daylightPlanCount(activities,preview.trip))preview.notes.push('تقدير ضوء النهار لا يمثل ساعات تشغيل مؤكدة.');
 preview.unscheduled.push(...reviewed.filter(c=>blocked.has(c.id)).map(c=>({id:c.id,reason:blocked.get(c.id)})));
 preview.notes.push('تمت مقارنة نوافذ المراجعة بأدلة النص المحفوظة. الأدلة العامة لا ترقى وحدها إلى موعد مؤكد؛ لا احتساب لمسار فعلي.');
 // Keep previous supplementary candidates without spending again.
 // Supplemental candidates are now included in the same reconciliation loop.
 const gaps=preview.coverageQuality.days.filter(d=>d.needsDiscovery).map(d=>({date:d.date,additionalActivityCount:Math.max(0,d.minActivities-d.activityCount),additionalActivityMinutes:Math.max(0,d.minActivityMinutes-d.activityMinutes)}));
 return {status:'unified_historical_draft',canApprove:false,providerRequests:0,sourceRequests:0,activities,preview,alternatives,supplementalCandidates,discovery:{required:gaps.length>0,gaps,excludedNames:[...reviewed,...supplementalCandidates].map(c=>c.name)},directFieldSummary:direct.summary,withheldMixedObservations:cards.flatMap(c=>c.sourceReview?.observations??[]).length-observations.length,previousSupplementAttempt:saved.previousSupplement?.attempt??null,supplementReport:saved.previousSupplement?.report??null,summary:{candidates:reviewed.length,baselineCandidates:originals.length,supplementalCandidates:supplementalCandidates.length,scheduled:preview.coverage.scheduledActivities,conditionalAlternatives:alternatives.length,confirmed:0,undercoveredDates:gaps.map(x=>x.date)},note:'إعادة معالجة تاريخية لا تثبت صلاحية المصادر الآن. لا يرسل هذا المسار حجوزات أو يعتمد برنامجًا.'};
}


// Explicit internal entry point; legacy reconciliation remains byte-for-byte
// unchanged. A model estimate is diagnostic metadata, not a new source field.
export function reconcileEvidenceWithVisitEstimates(saved,inspection,options){
 const result=reconcileEvidence(saved,inspection,options);
 const candidates=new Map([...saved.result.cards,...(saved.result.supplementalCandidates??[])].map(c=>[c.id,c]));
 return {...result,activities:result.activities.map(c=>({...c,...modelVisitEstimateFields(candidates.get(c.id),true)}))};
}

 // Offline integration only. The existing reconciliation and all its checks
 // remain responsible for the tentative window and eventual approval gate.
export function reconcileEvidenceWithEligibleVisitProposals(saved,inspection,options){
 const projected=projectEligibleVisitEstimates(saved,inspection);
 const result=reconcileEvidenceWithVisitEstimates(projected.saved,inspection,options);
 return {...result,visitProposalOutcomes:projected.outcomes};
}

function supplementalExtraction(report,input,modelBudgetProfile){
 if(report?.version===1&&report.status==='research_candidate'&&Array.isArray(report.cards)){
  const checkpoint=validateDiscoveryCheckpoint(report,input,{allowEmpty:true,modelBudgetProfile});
  return {cards:checkpoint.cards,rejected:checkpoint.rejected,unparsedCount:checkpoint.unparsedEvidenceBlocks.length,unparsedEvidence:[]};
 }
 const segments=evidenceSegments(report),local=extractLocal(segments),normalized=normalizeActivities(local,segments,input,{allowEmpty:true,modelBudgetProfile});
 return {cards:normalized.cards,rejected:normalized.rejected,unparsedCount:local.unparsed.length,unparsedEvidence:segments.filter(s=>local.unparsed.includes(s.id)).map(s=>({id:s.id,sources:s.sources??[],excerpt:s.excerpt}))};
}
function novelCandidates(cards,seen,room,preferences,gaps){
 const distinct=new Set(seen),novel=[];
 for(const c of cards){const k=key(c);if(!distinct.has(k)){distinct.add(k);novel.push(c)}}
 return prioritizeResearchCandidates(novel,room,preferences,new Set(gaps.map(g=>g.date)));
}
export async function unifiedResearch(saved,inspection,{supplement=false,discoverer=discover,env=process.env,fetcher=fetch,modelBudgetProfile=saved.modelBudgetProfile??'legacy'}={}){
 saved={...saved,modelBudgetProfile};
 const budget=candidateBudget(modelBudgetProfile),expanded=modelBudgetProfile==='expanded_v1';
 let result=reconcileEvidence(saved,inspection);
 if(!supplement||!result.discovery.required)return result;
 if(result.supplementalCandidates.length>=budget.supplement){result.supplementAttempt={status:'skipped',code:'CANDIDATE_LIMIT_REACHED'};return result;}
 if(saved.previousSupplement?.attempt?.status==='completed'){result.supplementAttempt={status:'skipped',code:'SAVED_SUPPLEMENT_REUSED'};return result;}
 const input=research(saved.input);
 // Single explicitly requested paid discovery; no automatic retry, no
 // promotion of new candidates into the itinerary.
 result.providerRequests=1;
 result.supplementAttempt={status:'started',...reviewOperationBudget(modelBudgetProfile,'supplement'),notFinancialCap:true};
 try{
  const report=await discoverer({...input,uncoveredDates:result.discovery.gaps.map(g=>g.date),coverageGaps:result.discovery.gaps,excludedNames:result.discovery.excludedNames},{env,fetcher,profile:'supplement',...(expanded?{modelBudgetProfile:saved.modelBudgetProfile}:{})});
  result.supplementReport=report;
  const normalized=supplementalExtraction(report,input,saved.modelBudgetProfile);
  const seen=new Set([...saved.result.cards,...result.supplementalCandidates].map(key));
  const room=Math.max(0,budget.supplement-result.supplementalCandidates.length);
  const additions=[];
  const pool=expanded?novelCandidates(normalized.cards,seen,room,input.activityPreferences,result.discovery.gaps):normalized.cards;
  for(const c of pool){
   const k=key(c);
   if(seen.has(k)||additions.length>=room){
    continue;
   }
   seen.add(k);
   additions.push({...c,id:nextSupplementId([...saved.result.cards,...result.supplementalCandidates,...additions]),sourceReview:{status:'not_reviewed',independentOrganizerConfirmation:false}});
  }
  const attempt={...result.supplementAttempt,status:'completed',newCandidates:additions.length,usage:report.usage??null,searchCalls:report.searchCalls??null,unparsedBlocks:normalized.unparsedCount,unparsedEvidence:normalized.unparsedEvidence,rejected:normalized.rejected};
  result=reconcileEvidence({...saved,result:{...saved.result,supplementalCandidates:[...result.supplementalCandidates,...additions]}},inspection);
  result.providerRequests=1;result.supplementAttempt=attempt;result.supplementReport=report;
 }catch(e){result.supplementAttempt={...result.supplementAttempt,status:'failed',code:reason(e)};}
 return result;
}
