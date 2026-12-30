// Keep receipts, owner IDs and file names inside the local replay process.
import {isDeepStrictEqual} from 'node:util';
import {journeyStatus} from './private-answer-cards.mjs';

export const viewports=[{width:320,height:740},{width:360,height:800},{width:390,height:844}];
function verified(cases){
 const valid=cases.filter(c=>c.status==='passed'&&c.proof&&journeyStatus(c.proof)==='passed'&&c.sourceUnchanged&&c.archiveUnchanged&&c.claimLedgerUnchanged);
 const matched=viewports.flatMap(({width,height})=>[false,true].map(lost=>
  valid.find(c=>c.viewport.width===width&&c.viewport.height===height&&c.lost===lost)
 )).filter(Boolean);
 const passed=matched.length;
 const edited=matched.filter(row=>row.proof.edited).length;
 const noCandidate=matched.filter(row=>!row.proof.edited&&row.proof.editReason==='no_candidate').length;
 const status=passed===viewports.length*2&&cases.length===passed?'passed':'failed';
 return {status,cases:cases.length,passed,edited,noCandidate};
}
function ineligible(row){
 if(row.status==='readback_error')return 'readback_error';
 if(row.status!=='completed')return 'not_completed';
 if(!row.original?.sha256||!row.receiptId)return 'archive_unavailable';
 if(row.review?.task!=='traveler_answer')return 'unsupported_contract';
 if(row.review.canSaveDraft!==true)return 'draft_unavailable';
 return null;
}
async function inspect(row,ordinal,exercise){
 const reason=ineligible(row);
 if(reason){
  const status=['archive_unavailable','readback_error'].includes(reason)?'failed':'skipped';
  return {ordinal,status,reason};
 }
 try{
  const cases=await exercise(ordinal,row.requestId,row.original.sha256);
  const coverage=verified(cases);
  const reason=['not_reopened','no_verified_edit','not_saved','save_blocked'].find(code=>cases.some(c=>c.status===code));
  return {ordinal,...coverage,...(reason?{reason}:{})};
 }catch(error){
  if(error?.code==='GENERAL_NATIVE_REPLAY_SOURCE_CHANGED')throw error;
  const failure=['not_reopened','no_verified_edit'].includes(error?.replayFailure)?error.replayFailure:'replay_failed';
  return {ordinal,status:'failed',reason:failure};
 }
}
export async function runArchiveChecks(read,exercise){
 const claims=read();
 const results=[];
 const counts={total:claims.length,passed:0,failed:0,skipped:0};
 for(const [index,row] of claims.entries()){
  const result=await inspect(row,index+1,exercise);
  results.push(result);
  counts[result.status]++;
 }
 if(!isDeepStrictEqual(claims,read()))throw new Error('Archive inventory changed');
 let status='passed';
 if(counts.failed)status='failed';
 else if(!counts.passed)status='no_eligible';
 else if(counts.skipped)status='partial';
 return {status,counts,results};
}
