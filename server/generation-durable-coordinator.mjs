// Trusted internal integration; the HTTP factory does not enable it yet.
// Restoring a draft never restores an approval, route observation or edit ID.
import {generationSourceRegistry} from './generation-source-registry.mjs';
import {restoreVerificationContext} from './generation-verification-snapshot.mjs';
export function restoreDurableDraft(stored,{env}){
 const {job,snapshot,preview,snapshotFingerprint}=stored,trip=preview.trip;
 const configuration=generationSourceRegistry(trip.destination,env);
 const hosts=(env.RIHLA_GENERATION_HOSTS??'').split(',').map(s=>s.trim()).filter(Boolean);
 const verificationContext=restoreVerificationContext(snapshot.verificationEvidence,{destination:trip.destination,hosts,registry:configuration.registry,records:snapshot.records});
 return {...(snapshot.consultedSourceAudit?{consultedSourceAudit:snapshot.consultedSourceAudit}:{}),...(snapshot.initialCandidateAudit?{initialCandidateAudit:snapshot.initialCandidateAudit}:{}),...(snapshot.initialModelTimingAudit?{initialModelTimingAudit:snapshot.initialModelTimingAudit}:{}),requestId:job.requestId,expiresAt:job.expiresAt,preview,records:snapshot.records,sourceBudget:snapshot.sourceBudget,modelBudgetProfile:snapshot.modelBudgetProfile,preferences:snapshot.preferences,alternatives:snapshot.alternatives,fixedCandidateIds:snapshot.fixedCandidateIds,discoveryInput:snapshot.discoveryInput??{destination:trip.destination,preferences:'تجارب محلية متنوعة',activityPreferences:snapshot.preferences},verificationContext,snapshotFingerprint,auditSampleId:snapshot.auditSampleId??trip.id,auditCreatedAt:snapshot.auditCreatedAt??job.createdAt,pendingEdit:null,pendingRepair:null,approved:false};
}
