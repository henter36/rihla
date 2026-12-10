// Operator report for a public pilot case; only existing projected diagnostics.
export function pilotDraftReport(store,requestId,draft){
 const snapshot=store.readGenerationDraft(requestId)?.snapshot;
 const progress=store.readGenerationProgress(requestId);
 return {
  allocationStrategy:draft.allocationStrategy,
  coverage:draft.coverage,days:draft.trip.days,sources:draft.model.sources,
  withheld:draft.withheld,issues:draft.issues,
  initialCandidateAudit:snapshot?.initialCandidateAudit??null,
  consultedSourceAudit:snapshot?.consultedSourceAudit??null,
  initialModelTimingAudit:snapshot?.initialModelTimingAudit??null,
  journeyProgress:progress??null,
  supplementFailure:progress?.stages?.find(s=>s.name==='provider:supplement_discovery'&&s.status==='failed')?.pilotFailure??null,
  evidenceSummary:snapshot?{
   candidates:snapshot.records.map(c=>({id:c.id,name:c.name,place:c.place,status:c.status,directEvidenceCount:c.directEvidenceCount??null,...(c.sourceBasis==='consulted_url'?{sourceBasis:c.sourceBasis,consultedSourceDecision:c.consultedSourceDecision}:{}),issues:c.issues??[],missing:c.missing??[]}))
  }:null
 };
}

// Do not serialize errors, raw text, source URLs, provider IDs or arbitrary
// fields. A rejected response has only the counters from parseResearch.
const count=value=>Number.isSafeInteger(value)&&value>=0?value:null;
export function pilotFailureDiagnostics(error){
 if(error?.code!=='UNSOURCED_RESULT'||!error.diagnostics)return null;
 const d=error.diagnostics;
 const status=['completed','incomplete','failed','cancelled','queued','in_progress'].includes(d.status)?d.status:'unknown';
 const reason=['max_output_tokens','content_filter'].includes(d.reason)?d.reason:null;
 const completedSearchCalls=count(d.completedSearchCalls),citations=count(d.citations),textParts=count(d.textParts);
 const refused=typeof d.refused==='boolean'?d.refused:null;
 const failedChecks=[];
 if(status!=='completed')failedChecks.push('RESPONSE_NOT_COMPLETED');
 if(completedSearchCalls===0)failedChecks.push('NO_COMPLETED_SEARCH');
 if(citations===0)failedChecks.push('NO_HTTPS_CITATION');
 if(textParts===0)failedChecks.push('NO_OUTPUT_TEXT');
 if(refused===true)failedChecks.push('MODEL_REFUSAL');
 if(reason==='content_filter')failedChecks.push('CONTENT_FILTER');
 return {status,reason,searchCalls:count(d.searchCalls),completedSearchCalls,textParts,citations,refused,outputTokens:count(d.outputTokens),reasoningTokens:count(d.reasoningTokens),failedChecks};
}
