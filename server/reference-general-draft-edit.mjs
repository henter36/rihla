// A draft is not an approved schedule. A flexible edit can be accepted
// on a proved unrelated day, not by ignoring its own or global blockers.
// All original diagnostics and claims remain available for review.
function blockerDay(item,days){
 const matching=days.filter(day=>item.dayId===day.id||item.dayId==null&&
  (item.subjectId===day.id||[...day.visits,...day.legs,...day.preliminaryOptions].some(row=>row.id===item.subjectId)));
 return matching.length===1?matching[0].id:null;
}
export function safeGeneralDraftEdit(before,after,editedDays){
 if(after.canApprove)return true;
 if(!before.canSaveDraft||!after.canSaveDraft||!editedDays.size)return false;
 const same=one=>JSON.stringify([one.code,one.dayId??null,one.subjectId??null]);
 const old=new Set(before.approvalBlockers.map(item=>same(item)));
 if(after.approvalBlockers.some(item=>!old.has(same(item))))return false;
 return [...before.approvalBlockers,...after.approvalBlockers].every(item=>{
  const id=blockerDay(item,before.claims.days);
  return id!==null&&!editedDays.has(id);
 });
}
