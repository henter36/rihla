import test from 'node:test';
import assert from 'node:assert/strict';
import {startGenerationQueueSchedule} from '../server/generation-queue-schedule.mjs';
test('independent scheduler coalesces timer ticks and stops before closing stores',async()=>{
 let timer,cleared=0,release,entered;
 const gate=new Promise(r=>{release=r}),started=new Promise(r=>{entered=r});
 let a=0,b=0;
 const scheduler=startGenerationQueueSchedule({dispatches:[{async tick(){a++;entered();await gate;return {status:'draft_ready'}}},{async tick(){b++;return {status:'idle'}}}],intervalMs:100,setTimer:fn=>{timer=fn;return 42},clearTimer:id=>{assert.equal(id,42);cleared++}});
 await started;
 const first=scheduler.tick();
 timer();timer();
 assert.equal(scheduler.tick(),first);
 let done=false;
 const closing=scheduler.stop().then(()=>{done=true});
 await Promise.resolve();assert.equal(done,false);
 release();await closing;
 assert.equal(a,1);assert.equal(b,0);assert.equal(cleared,1);
 assert.deepEqual(scheduler.status(),{draftReady:1,idle:0,busy:0,notTaken:0,failed:0});
 assert.equal(await scheduler.tick(),null);
 timer();await scheduler.stop();assert.equal(cleared,1);
});
test('scheduler isolates dispatch failures and records aggregate status only',async()=>{
 let timer,attempts=0;
 const scheduler=startGenerationQueueSchedule({dispatches:[{tick(){throw Error('private provider message')}},{async tick(){attempts++;return {status:'idle'}}}],intervalMs:100,setTimer:fn=>{timer=fn;return 1},clearTimer:()=>{}});
 try{
  await scheduler.tick();
  assert.deepEqual(scheduler.status(),{draftReady:0,idle:1,busy:0,notTaken:0,failed:1});
  timer();await scheduler.tick();assert.equal(attempts,2);
  assert.ok(!JSON.stringify(scheduler.status()).includes('private'));
 }finally{await scheduler.stop()}
});
