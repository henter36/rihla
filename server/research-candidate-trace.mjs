// Durable trace contains only local indices, IDs and known disposition codes.
// It is diagnostic, never evidence of availability or approval.
const reasons=new Set(['EVIDENCE_BLOCK_MISSING','QUOTE_NOT_IN_BLOCK','IDENTITY_NOT_IN_BLOCK','INVALID_ACTIVITY_FIELDS','OUTSIDE_TRIP_DATES','DUPLICATE']);
const id=(v,prefix)=>typeof v==='string'&&new RegExp('^'+prefix+'[1-9][0-9]*$').test(v);
function invalid(){throw Object.assign(new Error('INVALID_CANDIDATE_TRACE'),{code:'INVALID_CANDIDATE_TRACE'});}
function projectRow(row,index){
 if(row?.index!==index)invalid();
 const {disposition,reason,candidateId,evidenceId,relatedCandidateId}=row;
 const result={index,disposition};
 if(disposition==='selected_for_review'||disposition==='deferred'){
  if(!id(candidateId,'activity-')||evidenceId!=='e'+(index+1))invalid();
  if(disposition==='deferred'&&reason!=='CANDIDATE_NOT_SELECTED_FOR_REVIEW')invalid();
  return {...result,candidateId,evidenceId,...(disposition==='deferred'?{reason}:{})};
 }
 if(disposition==='not_processed'&&index>=30&&reason==='EXTRACTION_CANDIDATE_LIMIT')return {...result,reason};
 if(disposition==='not_selected'&&reasons.has(reason)){
  if(reason==='DUPLICATE'&&!id(relatedCandidateId,'activity-'))invalid();
  return {...result,reason,...(reason==='DUPLICATE'?{relatedCandidateId}:{})};
 }
 return invalid();
}
export function projectCandidateTrace(trace,count,cards){
 if(!Number.isSafeInteger(count)||count<0||!Array.isArray(trace)||trace.length!==count||!Array.isArray(cards))invalid();
 const rows=trace.map(projectRow),known=new Set(),selected=new Set(cards.map(c=>c.id));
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
