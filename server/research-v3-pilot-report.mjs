// Operator report for a public pilot case; only existing projected diagnostics.
export function pilotDraftReport(store,requestId,draft){
 const snapshot=store.readGenerationDraft(requestId)?.snapshot;
 const progress=store.readGenerationProgress(requestId);
 return {
  allocationStrategy:draft.allocationStrategy,
  coverage:draft.coverage,days:draft.trip.days,sources:draft.model.sources,
  withheld:draft.withheld,issues:draft.issues,
  initialCandidateAudit:snapshot?.initialCandidateAudit??null,
  initialModelTimingAudit:snapshot?.initialModelTimingAudit??null,
  journeyProgress:progress??null,
  evidenceSummary:snapshot?{
   candidates:snapshot.records.map(c=>({id:c.id,name:c.name,place:c.place,status:c.status,directEvidenceCount:c.directEvidenceCount??null,issues:c.issues??[],missing:c.missing??[]}))
  }:null
 };
}
