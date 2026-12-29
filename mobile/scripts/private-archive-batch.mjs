// Keep receipts, owner IDs and file names inside the local replay process.
import {isDeepStrictEqual} from 'node:util';

export const viewports=[{width:320,height:740},{width:360,height:800},{width:390,height:844}];
function verified(cases){
 const valid=cases.filter(c=>c.status==='passed'&&c.sourceUnchanged&&c.archiveUnchanged&&c.claimLedgerUnchanged);
 let passed=0;
 for(const {width,height} of viewports){
  for(const lost of [false,true]){
   if(valid.some(c=>c.viewport.width===width&&c.viewport.height===height&&c.lost===lost))passed++;
  }
 }
 return passed;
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
  const passed=verified(cases);
  const status=passed===viewports.length*2&&cases.length===passed?'passed':'failed';
  return {ordinal,status,cases:cases.length,passed};
 }catch(error){
  if(error?.code==='GENERAL_NATIVE_REPLAY_SOURCE_CHANGED')throw error;
  return {ordinal,status:'failed',reason:'replay_failed'};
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
