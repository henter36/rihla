import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),date='2027-01-02',root='/itineraries/jobs';
const id='11111111-1111-4111-8111-111111111111';
const raw={requestId:id,destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed',place:'Venue F',start:840,duration:30}],consent:true};
async function setup(t,researcher){
 const fixture=createOwnedSessionFixture({planningClock:()=>now,sessionClock:()=>now,privacyClock:()=>now,generationResearcher:researcher,generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');await fixture.runGenerationSchedule();
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port;
 async function request(account,path,data,expected){
  const response=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(account?{Authorization:'Bearer '+account.token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));
  assert.equal(response.headers.get('cache-control'),'no-store');return result;
 }
 return {fixture,a,b,request};
}
test('job HTTP accepts before research; long synthetic work remains queryable and restores the same draft',async t=>{
 let release,started,calls=0;
 const gate=new Promise(r=>{release=r}),entered=new Promise(r=>{started=r});
 const {fixture,a,b,request}=await setup(t,async input=>{
  calls++;assert.ok(!JSON.stringify(input).includes('Private lodging'));
  started();await gate;return {activities:[],preview:{trip:{days:[]}}};
 });
 let work;
 try{
  await request(null,root,raw,401);
  await request(a,root,{...raw,ownerId:b.id},400);
  await request(a,root,{...raw,consent:false},400);
  await request(a,root,{...raw,activityPreferences:{interests:['not-a-real-interest']}},400);
  await request(a,root,{...raw,planning:{...raw.planning,zone:'Invalid/Zone'}},400);
  await request(a,root+'/'+id,undefined,404);
  const accepted=await request(a,root,raw,202);
  assertCurrentResponse('acceptItineraryJob',202,accepted);
  assert.equal(accepted.status,'queued');assert.equal(calls,0);
  assert.deepEqual(await request(a,root,raw,202),accepted);
  await request(a,root,{...raw,destination:'Other'},409);
  await request(b,root+'/'+id,undefined,404);
  work=fixture.runGenerationSchedule();await entered;
  const running=await request(a,root+'/'+id,undefined,200);
  assertCurrentResponse('readItineraryJob',200,running);
  assert.equal(running.status,'running');assert.equal(calls,1);
  await delay(15100);
  assert.equal((await request(a,root+'/'+id,undefined,200)).status,'running');
  release();await work;
  const ready=await request(a,root+'/'+id,undefined,200);
  assertCurrentResponse('readItineraryJob',200,ready);
  assert.equal(ready.status,'draft_ready');
  const draft=await request(a,'/itineraries/'+id,undefined,200);
  assertCurrentResponse('readItinerary',200,draft);
  assert.equal(draft.trip.id,ready.draftTripId);
  assert.equal(draft.trip.days[0].activities[0].start,840);
  assert.deepEqual(await request(a,root,raw,200),ready);
  await request(b,'/itineraries/'+id,undefined,404);
  await fixture.runGenerationSchedule();assert.equal(calls,1);
 }finally{release();await work}
});
test('job HTTP does not silently retry a failed researcher',async t=>{
 let calls=0;
 const {fixture,a,request}=await setup(t,async()=>{calls++;throw Error('private raw error')});
 await request(a,root,raw,202);await fixture.runGenerationSchedule();
 const status=await request(a,root+'/'+id,undefined,200);
 assertCurrentResponse('readItineraryJob',200,status);
 assert.deepEqual(status,{requestId:id,status:'unknown_outcome'});
 assert.deepEqual(await request(a,root,raw,200),status);
 await fixture.runGenerationSchedule();assert.equal(calls,1);
});
