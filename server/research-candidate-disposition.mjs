// Internal audit of the actual assembled draft, not an approval gate.
// Scope: primary structured discovery. Supplementary and user stops are not
// counted in the primary denominator. Absence of evidence is not invalidity.
import {projectCandidateTrace} from './research-candidate-trace.mjs';
const code=value=>typeof value==='string'&&/^[A-Z_]{1,100}$/.test(value)?value:'UNSPECIFIED_REASON';
function outcome(row,records,scheduled,withheld){
 if(row.disposition!=='selected_for_review')return {...row,finalDisposition:row.disposition};
 const id=row.candidateId,record=records.get(id),stop=scheduled.has(id),reason=withheld.get(id);
 if(stop&&record&&!reason)return {...row,finalDisposition:'scheduled_tentative'};
 if(stop)return {...row,finalDisposition:'inconsistent',finalReason:'SCHEDULE_RECORD_CONFLICT'};
 if(reason)return {...row,finalDisposition:'withheld',finalReason:reason};
 return {...row,finalDisposition:'unaccounted',finalReason:record?'NO_SCHEDULE_OR_WITHHELD_REASON':'REVIEW_RECORD_MISSING'};
}
export function auditPrimaryCandidateDisposition(checkpoint,result,preview){
 if(checkpoint?.candidateTrace===undefined)return {status:'trace_unavailable',generatedCandidates:null,unaccounted:null};
 const trace=projectCandidateTrace(checkpoint.candidateTrace,checkpoint.generatedCandidates,checkpoint.cards);
 const records=new Map((result?.activities??[]).map(c=>[c.id,c]));
 const scheduled=new Set((preview?.trip?.days??[]).flatMap(d=>(d.activities??[]).map(a=>a.id)));
 const withheld=new Map((preview?.withheld??[]).map(w=>[w.activityId,code(w.reason)]));
 const rows=trace.map(row=>outcome(row,records,scheduled,withheld));
 const unaccounted=rows.filter(row=>['unaccounted','inconsistent'].includes(row.finalDisposition)).length;
 return {status:'primary_candidate_disposition_audit',generatedCandidates:trace.length,unaccounted,scheduledTentative:rows.filter(row=>row.finalDisposition==='scheduled_tentative').length,rows,availabilityConfirmed:false};
}
