import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {createLiveCalibrationTest} from './helpers/traveler-calibration.mjs';

async function reviewJob(t,scenario){
 const host=createLiveCalibrationTest(scenario);
 t.after(()=>host.close());
 let base=await host.listen(),[owner]=host.accounts;
 const jobs='/itineraries/jobs',path=jobs+'/'+host.input.requestId;
 const draft='/itineraries/'+host.input.requestId;
 async function request(route,body,expected=200){
  const response=await fetch(base+route,{method:body?'POST':'GET',headers:{
   Authorization:'Bearer '+owner.token,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal(response.status,expected);
  return response.json();
 }
 await request(jobs,host.input,202);
 let job=await request(path);
 for(let i=0;i<100&&job.status==='running';i++){await sleep(15);job=await request(path)}
 assert.equal(job.status,'unavailable');
 assert.equal(job.review.days.length,4);
 assert.equal(job.review.days.flatMap(d=>d.visits).length,5);
 assert.equal(Object.hasOwn(job,'draftTripId'),false);
 await request(draft,undefined,404);
 await request(draft+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},409);
 assert.deepEqual((await request('/me/trips')).trips,[]);
 ({base,owner}=await host.restart({expired:true}));
 assert.equal((await fetch(base+path)).status,401);
 assert.deepEqual(await request(path),job);
 await request(draft+'/approve',{},403);
 assert.equal(host.generationCalls(),1);
 return job.review;
}

for(const [scenario,index,suffix] of [['before-arrival',0,'before_arrival'],['after-departure',3,'after_departure']]){
 test('read-only CAL-03 keeps the affected day and direction after restart: '+scenario,async t=>{
  const review=await reviewJob(t,scenario);
  assert.equal(review.reason,'needs_review');
  assert.equal(review.transportOrder,true);
  assert.deepEqual(new Set(Object.keys(review)),new Set(['days','reason','transportOrder']));
  for(const [i,day] of review.days.entries()){
   if(i===index)assert.deepEqual(day.transportOrder,['visit_'+suffix,'transfer_'+suffix]);
   else assert.equal(Object.hasOwn(day,'transportOrder'),false);
  }
  assert.equal(review.days[1].visits[1].start,900);
  assert.doesNotMatch(JSON.stringify(review),/d1-l1|hotel-to-plaza|train-to-madrid|WHOLE_|subjectId|dayId/);
 });
}
test('an impossible train duration is not attributed to a particular visit or transfer',async t=>{
 const review=await reviewJob(t,'train-order');
 assert.equal(review.transportOrder,true);
 assert.ok(review.days.every(day=>!Object.hasOwn(day,'transportOrder')));
});
for(const [scenario,reason] of [['moved','fixed_changed'],['missing','missing_leg']]){
 test('existing CAL-03 review reason is preserved without a transport warning: '+reason,async t=>{
  const review=await reviewJob(t,scenario);
  assert.equal(review.reason,reason);
  assert.equal(Object.hasOwn(review,'transportOrder'),false);
  assert.ok(review.days.every(day=>!Object.hasOwn(day,'transportOrder')));
 });
}
test('a visit at arrival is not blamed for earlier transfers and missing-leg remains visible',async t=>{
 const review=await reviewJob(t,'transfer-only');
 assert.equal(review.reason,'missing_leg');
 assert.equal(review.transportOrder,true);
 assert.deepEqual(review.days[0].transportOrder,['transfer_before_arrival']);
 assert.ok(review.days.slice(1).every(day=>!Object.hasOwn(day,'transportOrder')));
});
test('an invalid day with a shared visit and leg ID remains readable without attributing the conflict',async t=>{
 const review=await reviewJob(t,'ambiguous-order');
 assert.equal(review.transportOrder,true);
 assert.ok(review.days.every(day=>!Object.hasOwn(day,'transportOrder')));
});
