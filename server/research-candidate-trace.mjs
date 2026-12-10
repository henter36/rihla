// Durable trace contains only local indices, IDs and known disposition codes.
// It is diagnostic, never evidence of availability or approval.
const reasons=new Set(['EVIDENCE_BLOCK_MISSING','QUOTE_NOT_IN_BLOCK','IDENTITY_NOT_IN_BLOCK','INVALID_ACTIVITY_FIELDS','OUTSIDE_TRIP_DATES','DUPLICATE']);
const id=(v,prefix)=>typeof v==='string'&&new RegExp('^'+prefix+'[1-9][0-9]*$').test(v);
function invalid(){throw Object.assign(new Error('INVALID_CANDIDATE_TRACE'),{code:'INVALID_CANDIDATE_TRACE'});}
function projectIdentified(row,index){
 const {disposition,reason,candidateId,evidenceId}=row;
 if(!id(candidateId,'activity-')||evidenceId!=='e'+(index+1))invalid();
 if(disposition==='deferred'){
  if(reason!=='CANDIDATE_NOT_SELECTED_FOR_REVIEW')invalid();
  return {index,disposition,candidateId,evidenceId,reason};
 }
 return {index,disposition,candidateId,evidenceId};
}
function projectRejected(row,index){
 const {disposition,reason,relatedCandidateId}=row;
 if(!reasons.has(reason))invalid();
 if(reason==='DUPLICATE'){
  if(!id(relatedCandidateId,'activity-'))invalid();
  return {index,disposition,reason,relatedCandidateId};
 }
 return {index,disposition,reason};
}
function projectRow(row,index){
 if(row?.index!==index)invalid();
 switch(row.disposition){
  case 'selected_for_review':
  case 'deferred':return projectIdentified(row,index);
  case 'not_processed':
   if(index<30||row.reason!=='EXTRACTION_CANDIDATE_LIMIT')invalid();
   return {index,disposition:row.disposition,reason:row.reason};
  case 'not_selected':return projectRejected(row,index);
  default:return invalid();
 }
}
export function projectCandidateTrace(trace,count,cards){
 if(!Number.isSafeInteger(count)||count<0||!Array.isArray(trace)||trace.length!==count||!Array.isArray(cards))invalid();
 const rows=trace.map((row,index)=>projectRow(row,index)),known=new Set(),selected=new Set(cards.map(c=>c.id));
 for(const row of rows){
  if(row.candidateId){
   if(known.has(row.candidateId)||selected.has(row.candidateId)!==(row.disposition==='selected_for_review'))invalid();
   known.add(row.candidateId);
  }
  if(row.relatedCandidateId&&!known.has(row.relatedCandidateId))invalid();
 }
 if(rows.filter(r=>r.disposition==='selected_for_review').length!==selected.size)invalid();
 return rows;
}
