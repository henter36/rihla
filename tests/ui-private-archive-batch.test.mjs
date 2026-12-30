import test from 'node:test';
import assert from 'node:assert/strict';
import {journeyStatus} from '../mobile/scripts/private-answer-cards.mjs';
import {runArchiveChecks,viewports} from '../mobile/scripts/private-archive-batch.mjs';

const claim={status:'completed',requestId:'PRIVATE',receiptId:'PRIVATE',original:{sha256:'PRIVATE'},
 review:{task:'traveler_answer',canSaveDraft:true}};
const full=viewports.flatMap(viewport=>[false,true].map(lost=>({
 viewport,lost,status:'passed',proof:{saved:true,reopened:true,edited:true},archiveUnchanged:true,sourceUnchanged:true,claimLedgerUnchanged:true
})));
test('Chrome batch selects only owned eligible receipts and reports partial coverage',async()=>{
 const rows=[claim,{...claim,status:'unknown'},{...claim,review:{task:'other'}},{...claim,review:{...claim.review,canSaveDraft:false}}];
 const calls=[];
 const result=await runArchiveChecks(()=>rows,(...args)=>{calls.push(args);return full});
 assert.deepEqual(calls,[[1,claim.requestId,claim.original.sha256]]);
 assert.equal(result.status,'partial');
 assert.deepEqual(result.counts,{total:4,passed:1,skipped:3,failed:0});
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
 assert.equal((await runArchiveChecks(()=>[],()=>full)).status,'no_eligible');
});
test('missing archives, repeated screens and failed checks never count as full proof',async()=>{
 const rows=[{...claim,original:null},claim,claim,claim,claim];
 const result=await runArchiveChecks(()=>rows,ordinal=>{
  if(ordinal===2)throw new Error('PRIVATE');
  if(ordinal===3)return full.map(()=>full[0]);
  if(ordinal===4)return full.map(c=>({...c,archiveUnchanged:false}));
  return full;
 });
 assert.equal(result.status,'failed');
 assert.deepEqual(result.counts,{total:5,passed:1,skipped:0,failed:4});
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
});
test('changed source stops further replays and changed inventory prevents success',async()=>{
 let calls=0;
 await assert.rejects(runArchiveChecks(()=>[claim,claim],()=>{
  calls++;
  throw Object.assign(new Error('changed'),{code:'GENERAL_NATIVE_REPLAY_SOURCE_CHANGED'});
 }),/changed/);
 assert.equal(calls,1);
 const snapshots=[[claim],[]];
 await assert.rejects(runArchiveChecks(()=>snapshots.shift(),()=>full),/inventory changed/);
});

test('protected-only trips reopen without claiming an edit, even when responses were lost',async()=>{
 const proof={saved:true,reopened:true,edited:false,editReason:'no_candidate'};
 const result=await runArchiveChecks(()=>[claim],()=>full.map(row=>({...row,proof,status:journeyStatus(proof)})));
 assert.equal(result.status,'passed');
 assert.deepEqual(result.results[0],{ordinal:1,status:'passed',cases:6,passed:6,edited:0,noCandidate:6});
 assert.equal(journeyStatus({...proof,saved:false}),'not_saved');
 assert.equal(journeyStatus({...proof,previouslySaved:true,saved:false}),'passed');
});
test('a missing reopen and unverified candidate remain separate failures',async()=>{
 const missing={saved:true,reopened:false,edited:false,editReason:'no_candidate'};
 const candidate={saved:true,reopened:true,edited:false};
 const result=await runArchiveChecks(()=>[claim,claim,claim],ordinal=>{
  if(ordinal===3)throw Object.assign(new Error('PRIVATE'),{replayFailure:'no_verified_edit'});
  const proof=ordinal===1?missing:candidate;
  return full.map(row=>({...row,proof,status:journeyStatus(proof)}));
 });
 assert.equal(result.counts.failed,3);
 assert.deepEqual(result.results.map(row=>row.reason),['not_reopened','no_verified_edit','no_verified_edit']);
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
});
