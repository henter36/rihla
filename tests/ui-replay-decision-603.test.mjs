import test from 'node:test';
import assert from 'node:assert/strict';
import {openSavedModel,waitForDraft,checkPromotion,expectedDrops} from '../mobile/scripts/replay-decision.mjs';

test('open consumes its own model response before approval',async()=>{
 const events=[];
 let respond;
 const read=path=>new Promise(resolve=>{events.push(path);respond=resolve});
 const opened=openSavedModel(read,name=>events.push(name));
 await Promise.resolve();
 assert.deepEqual(events,['/model','افتح البرنامج']);
 respond({revision:3});
 assert.equal((await opened).revision,3);
});

test('wait for rendered draft, including the blocked state before checking absence',async()=>{
 for(const allowed of [false,true]){
  let rendered;
  const page={getByText:()=>({waitFor(){rendered='notice'}})};
  const button=()=>({waitFor(){rendered='button'},count(){
   assert.equal(rendered,allowed?'button':'notice');
   return Number(allowed);
  }});
  await waitForDraft(page,button,allowed);
 }
});

test('approval advances only the stage and revision of the same saved trip',()=>{
 const before={id:'trip',revision:3,decision:{stage:'draft',canApprove:true},journey:{days:[1,2]}};
 const after={...before,revision:4,decision:{stage:'conditional',canApprove:true}};
 checkPromotion(before,after);
 for(const patch of [{revision:3},{id:'other'},{journey:{}},{decision:before.decision}]){
  assert.throws(()=>checkPromotion(before,{...after,...patch}),assert.AssertionError);
 }
});

test('unavailable edit never counts as a dropped edit response',()=>{
 assert.deepEqual(expectedDrops(true,false),['save']);
 assert.deepEqual(expectedDrops(true,true),['save','edit']);
 assert.deepEqual(expectedDrops(false,true),[]);
});
