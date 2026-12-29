import test from 'node:test';
import assert from 'node:assert/strict';
import {runArchiveChecks,viewports} from '../mobile/scripts/private-archive-batch.mjs';

const claim={status:'completed',requestId:'PRIVATE',receiptId:'PRIVATE',original:{sha256:'PRIVATE'},
 review:{task:'traveler_answer',canSaveDraft:true}};
const full=viewports.flatMap(viewport=>[false,true].map(lost=>({
 viewport,lost,status:'passed',archiveUnchanged:true,sourceUnchanged:true,claimLedgerUnchanged:true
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
