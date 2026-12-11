// Read-only replay of the saved public Madrid pilot. No transport or ledger
// imports; no traveler data or production store access. Operator evidence
// must refer to the exact report bytes and run, not a different plan.
import {createHash} from 'node:crypto';
import {readReferencePlanReportValue} from './reference-plan-task-result.mjs';
import {normalizeReferenceEndpoints} from './reference-endpoint-aliases.mjs';
import {inspectReferenceSchedule} from './reference-plan-schedule-diagnostics.mjs';
import {inspectReferenceProtected} from './reference-plan-protected-diagnostics.mjs';
import {projectObservedReferenceView} from './reference-observed-view.mjs';
import {projectUnverifiedReferenceDraft} from './reference-draft-projection.mjs';

const fail=()=>Object.assign(new Error('REFERENCE_REPLAY_INVALID'),{code:'REFERENCE_REPLAY_INVALID'});
function parse(value){
 if(typeof value!=='string'){throw fail()}
 try{return JSON.parse(value)}catch{throw fail()}
}
export function replayReferencePilot(reportText,{evidenceText,now=new Date().toISOString()}={}){
 const report=parse(reportText),sha256=createHash('sha256').update(reportText).digest('hex');
 if(report?.caseId!=='MAD22-REFERENCE-01'||report.result!=='plan'||
  typeof report.runId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(report.runId)){throw fail()}
 const original=readReferencePlanReportValue(report.identity,report.plan);
 if(original.result!=='plan'||original.days.length!==1||original.days[0].date!=='2026-12-22'||
  original.days[0].start!==540||original.days[0].end!==1140){throw fail()}
 const normalized=normalizeReferenceEndpoints(original);
 const before=[...inspectReferenceSchedule(original),...inspectReferenceProtected(original,[])];
 const after=[...inspectReferenceSchedule(normalized.plan),...inspectReferenceProtected(normalized.plan,[])];
 let view;
 if(evidenceText===undefined){
  view=projectUnverifiedReferenceDraft(normalized.plan);
 }else{
  const evidence=parse(evidenceText);
  if(evidence?.runId!==report.runId||evidence.reportSha256!==sha256){throw fail()}
  view=projectObservedReferenceView(normalized.plan,{sources:evidence.sources,observations:evidence.observations,now});
 }
 return {caseId:report.caseId,runId:report.runId,reportSha256:sha256,networkExecuted:false,
  reviewBasis:evidenceText===undefined?'no_independent_observations':'operator_supplied_observations',
  diagnosticsBefore:before,diagnosticsAfter:after,endpointChanges:normalized.changes,
  displayedVisits:view.plan.days[0].visits.length,preliminaryOptions:view.plan.days[0].preliminaryOptions.length,
  plan:view.plan};
}
