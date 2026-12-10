// Initial generation outcome, not a live status of an edited itinerary.
// Reuse the primary discovery trace; no source text, personal request or
// approval data enters the diagnostic projection.
import {auditPrimaryCandidateDisposition} from './research-candidate-disposition.mjs';
import {projectCandidateTrace} from './research-candidate-trace.mjs';
import {diagnosticUnavailable,TRACE_UNAVAILABLE,AUDIT_UNAVAILABLE} from './research-diagnostic-status.mjs';
const fail=()=>Object.assign(new Error('INVALID_INITIAL_CANDIDATE_AUDIT'),{code:'INVALID_INITIAL_CANDIDATE_AUDIT'});
export function primaryTraceContext(state){
 if(state?.researchStrategy!=='model_first')return {};
 const checkpoint=state.stages?.['provider:discovery']?.value;
 if(checkpoint?.candidateTraceDiagnostic!==undefined)return {primaryTraceDiagnostic:diagnosticUnavailable(TRACE_UNAVAILABLE)};
 if(checkpoint?.candidateTrace===undefined)return {};
 const cards=checkpoint.cards.map(c=>({id:c.id}));
 try{
  return {primaryDiscoveryTrace:{cards,generatedCandidates:checkpoint.generatedCandidates,candidateTrace:projectCandidateTrace(checkpoint.candidateTrace,checkpoint.generatedCandidates,cards)}};
 }catch(e){
  if(e?.code!=='INVALID_CANDIDATE_TRACE')throw e;
  return {primaryTraceDiagnostic:diagnosticUnavailable(TRACE_UNAVAILABLE)};
 }
}
function buildInitialCandidateAudit(rawResult,result,preview){
 const trace=rawResult?.primaryDiscoveryTrace;
 if(!trace)return null;
 const retained=new Set((result.activities??[]).map(c=>c.id));
 const excluded=(rawResult.activities??[]).filter(c=>!retained.has(c.id)).map(c=>({activityId:c.id,reason:'RECOMMENDATION_GATE_EXCLUDED'}));
 const audit=auditPrimaryCandidateDisposition(trace,result,{...preview,withheld:[...preview.withheld,...excluded]});
 return projectInitialCandidateAudit({...audit,revision:preview.trip.revision});
}
export function initialCandidateAudit(rawResult,result,preview){
 if(rawResult?.primaryTraceDiagnostic!==undefined)return diagnosticUnavailable(TRACE_UNAVAILABLE);
 try{return buildInitialCandidateAudit(rawResult,result,preview)}
 catch(e){
  if(!['INVALID_CANDIDATE_TRACE','INVALID_INITIAL_CANDIDATE_AUDIT'].includes(e?.code))throw e;
  return diagnosticUnavailable(AUDIT_UNAVAILABLE);
 }
}
export function retainedInitialCandidateAudit(raw){
 if(raw?.status==='diagnostic_unavailable')return diagnosticUnavailable(raw.code===TRACE_UNAVAILABLE?TRACE_UNAVAILABLE:AUDIT_UNAVAILABLE);
 try{return projectInitialCandidateAudit(raw)}
 catch(e){
  if(!['INVALID_CANDIDATE_TRACE','INVALID_INITIAL_CANDIDATE_AUDIT'].includes(e?.code))throw e;
  return diagnosticUnavailable(AUDIT_UNAVAILABLE);
 }
}
function finalRow(row,trace){
 const disposition=row.finalDisposition;
 if(trace.disposition!=='selected_for_review'){
  if(disposition!==trace.disposition)throw fail();
  return {...trace,finalDisposition:disposition};
 }
 if(disposition==='scheduled_tentative')return {...trace,finalDisposition:disposition};
 if(!['withheld','unaccounted','inconsistent'].includes(disposition)||typeof row.finalReason!=='string'||!/^[A-Z_]{1,100}$/.test(row.finalReason))throw fail();
 return {...trace,finalDisposition:disposition,finalReason:row.finalReason};
}
export function projectInitialCandidateAudit(raw){
 if(raw?.revision!==1||raw.status!=='primary_candidate_disposition_audit'||raw.availabilityConfirmed!==false||!Array.isArray(raw.rows))throw fail();
 const cards=raw.rows.filter(r=>r.disposition==='selected_for_review').map(r=>({id:r.candidateId}));
 const trace=projectCandidateTrace(raw.rows,raw.generatedCandidates,cards);
 const rows=trace.map((r,i)=>finalRow(raw.rows[i],r));
 const unaccounted=rows.filter(r=>['unaccounted','inconsistent'].includes(r.finalDisposition)).length;
 const scheduledTentative=rows.filter(r=>r.finalDisposition==='scheduled_tentative').length;
 if(raw.unaccounted!==unaccounted||raw.scheduledTentative!==scheduledTentative)throw fail();
 return {revision:1,status:raw.status,generatedCandidates:trace.length,unaccounted,scheduledTentative,rows,availabilityConfirmed:false};
}
