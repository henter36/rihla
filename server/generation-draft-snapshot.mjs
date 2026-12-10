import {projectConsultedSourceAudit} from './research-model-first-source-replay.mjs';
import {retainModelTimingAudit} from './generation-model-timing-audit.mjs';
import {retainedInitialCandidateAudit} from './generation-candidate-audit.mjs';
import {validateModelVisitEstimateRecord} from './research-model-visit-estimate.mjs';
import {validateModelBudgetProfile} from './research-model-budget.mjs';
import {DEFAULT_SOURCE_REQUESTS,validateSourceBudget} from './research-source-budget.mjs';
// Versioned server-owned draft, not a serialized provider journal or approval.
import {captureVerificationSnapshot,normalizeVerificationSnapshot} from './generation-verification-snapshot.mjs';
import {validateCoreTrip} from './trip-model.mjs';
import {normalizeActivityPreferences} from './research-activity-preferences.mjs';
import {summarizeItinerary} from './itinerary-planner.mjs';
const fail=()=>Object.assign(Error('GENERATION_DRAFT_SNAPSHOT_INVALID'),{code:'GENERATION_DRAFT_SNAPSHOT_INVALID'});
const pick=(x,keys)=>Object.fromEntries(keys.filter(k=>x!=null&&Object.hasOwn(x,k)).map(k=>[k,x[k]]));
const array=x=>Array.isArray(x)?x:[];
function tripForStorage(t){
 validateCoreTrip(t);
 if(t.routes.length||t.bookingHistory||t.days.some(d=>d.activeResume||d.skippedActivities)){throw fail()}
 return {...pick(t,['id','revision','destination','destinationCity','destinationCountry','travelers','lodgingPlan']),routes:[],days:t.days.map(d=>({...pick(d,['id','date','zone','startPlace','endPlace','start','end','mode']),activities:d.activities.map(a=>pick(a,['id','title','place','start','duration','earliest','latest','fixed','completed','bookingKey','bookingEvidence','provenance']))}))};
}
function identityForStorage(i){
 return {...pick(i,['activityId','venueName','locationStatus','issues']),venueObservations:array(i.venueObservations).map(v=>({...pick(v,['name','pointKind','point']),sources:array(v.sources).map(s=>pick(s,['url']))}))};
}
function recordForStorage(c){
 const estimate=c.planningVisitEstimate===undefined?null:validateModelVisitEstimateRecord(c.planningVisitEstimate);
 if(estimate&&(c.planningWindowBasis==='fixed_session'||c.planningVisitMinutes!=null&&c.planningVisitMinutes!==estimate.minutes)){throw fail()}
 return {...pick(c,['id','name','place','status','planningVisitMinutes','planningWindows','planningWindowBasis','planningEntrance','directEvidenceCount','historicalEvidenceCount','directCandidateDates','issues','missing','canApprove']),
  ...(c.sourceBasis==='consulted_url'?{sourceBasis:c.sourceBasis,consultedSourceDecision:c.consultedSourceDecision}:{}),
  ...(estimate?{planningVisitEstimate:estimate}:{}),
  ...(c.identity?{identity:identityForStorage(c.identity)}:{}),
  sourceReview:pick(c.sourceReview,['status','eligibleDates','excludedDates','conflicts','unresolved','identityReviewRequired','independentOrganizerConfirmation']),
  fields:array(c.fields).map(f=>pick(f,['field','value','url','sha256','retrievedAt','page','sourcePeriodYear','matchedName','authority','status'])),
  cardEvidence:array(c.cardEvidence).map(e=>pick(e,['activityId','title','place','date','field','value','url','retrievedAt','sha256'])),
  ...(c.source?{source:pick(c.source,['url'])}:{}),
  ...(Array.isArray(c.sources)?{sources:c.sources.map(s=>pick(s,['url']))}:{})};
}
export function generationDraftSnapshot(d){
 if(!Array.isArray(d?.records)||!Array.isArray(d.preview?.withheld)||!Array.isArray(d.fixedCandidateIds)||!Array.isArray(d.alternatives)||d.approved){throw fail()}
 const trip=tripForStorage(d.preview.trip),preferences=normalizeActivityPreferences(d.preferences),records=d.records.map(recordForStorage);
 const sourceBudget=validateSourceBudget(d.sourceBudget),modelBudgetProfile=validateModelBudgetProfile(d.modelBudgetProfile);
 const withheld=d.preview.withheld.map(w=>pick(w,['activityId','reason']));
 const verificationEvidence=d.verificationContext?captureVerificationSnapshot(d.verificationContext,trip.destination,records):normalizeVerificationSnapshot(d.verificationEvidence,trip.destination,records);
 summarizeItinerary(trip,records,preferences,withheld);
 return structuredClone({version:trip.lodgingPlan?2:1,trip,records,preferences,withheld,fixedCandidateIds:[...d.fixedCandidateIds],
  alternatives:d.alternatives.map(a=>pick(a,['activityId','name','place','dates','reason','status','scheduleConfirmed'])),
  ...(sourceBudget===DEFAULT_SOURCE_REQUESTS?{}:{sourceBudget}),
  ...(modelBudgetProfile==='legacy'?{}:{modelBudgetProfile}),
  ...(verificationEvidence?{verificationEvidence}:{}),
  ...(d.consultedSourceAudit===undefined?{}:{consultedSourceAudit:projectConsultedSourceAudit(d.consultedSourceAudit)}),
  ...(d.initialCandidateAudit?{initialCandidateAudit:retainedInitialCandidateAudit(d.initialCandidateAudit)}:{}),
  ...(d.initialModelTimingAudit===undefined?{}:{initialModelTimingAudit:retainModelTimingAudit(d.initialModelTimingAudit)}),
  ...(d.discoveryInput?{discoveryInput:pick(d.discoveryInput,['destination','preferences','activityPreferences'])}:{}),
  ...(typeof d.auditSampleId==='string'&&Number.isSafeInteger(d.auditCreatedAt)?{auditSampleId:d.auditSampleId,auditCreatedAt:d.auditCreatedAt}:{}),
  ...(typeof d.preview.allocationStrategy==='string'?{allocationStrategy:d.preview.allocationStrategy}:{})});
}
export function restoreGenerationDraftSnapshot(raw){
 if(![1,2].includes(raw?.version)||raw.version===2!==Boolean(raw.trip?.lodgingPlan)){throw fail()}
 const snapshot=generationDraftSnapshot({preview:{trip:raw.trip,withheld:raw.withheld,allocationStrategy:raw.allocationStrategy},records:raw.records,sourceBudget:raw.sourceBudget,modelBudgetProfile:raw.modelBudgetProfile,preferences:raw.preferences,fixedCandidateIds:raw.fixedCandidateIds,alternatives:raw.alternatives,verificationEvidence:raw.verificationEvidence,consultedSourceAudit:raw.consultedSourceAudit,initialCandidateAudit:raw.initialCandidateAudit,initialModelTimingAudit:raw.initialModelTimingAudit,discoveryInput:raw.discoveryInput,auditSampleId:raw.auditSampleId,auditCreatedAt:raw.auditCreatedAt});
 return {snapshot,preview:{...summarizeItinerary(snapshot.trip,snapshot.records,snapshot.preferences,snapshot.withheld),...(snapshot.allocationStrategy?{allocationStrategy:snapshot.allocationStrategy}:{})}};
}
