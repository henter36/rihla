import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),date='2027-01-02',id='11111111-1111-4111-8111-111111111111';
const input={requestId:id,destination:'Synthetic City',startDate:date,endDate:date,planning:{basePlace:'fixture-base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Synthetic fixed',place:'fixture-fixed',start:840,duration:30}],consent:true};
test('synthetic owned job can review places and routes and save the same draft without network',async t=>{
 let calls=0;
 const fixture=createOwnedSessionFixture({planningClock:()=>now,sessionClock:()=>now,privacyClock:()=>now,syntheticMaps:true,generationResearcher:async()=>{calls++;return {activities:[],preview:{trip:{days:[]}}}},generationSchedule:{intervalMs:100,setTimer:()=>1,clearTimer:()=>{}}});
 t.after(async()=>{if(fixture.server.listening){await new Promise(r=>fixture.server.close(r))}await fixture.cleanup()});
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');await fixture.runGenerationSchedule();
 const [a,b]=fixture.accounts,base='http://127.0.0.1:'+fixture.server.address().port,root='/itineraries/'+id;
 async function req(account,path,data,status=200){
  const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(account?{Authorization:'Bearer '+account.token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const result=await r.json();assert.equal(r.status,status,JSON.stringify(result));return result;
 }
 await req(null,'/places/preview',{query:'fixture-base'},401);
 assert.equal((await req(a,'/itineraries/jobs',input,202)).status,'queued');
 await fixture.runGenerationSchedule();
 const job=await req(a,'/itineraries/jobs/'+id);
 assert.equal(job.status,'draft_ready');
 const draft=await req(a,root);
 assert.equal(draft.trip.id,job.draftTripId);
 await req(b,root+'/route-review',undefined,404);
 const selection=await req(a,root+'/route-review');delete selection.canApprove;
 for(const day of selection.days){
  for(const stop of day.stops){
   const result=await req(a,'/places/preview',{query:stop.label});
   assert.equal(result.places[0].placeId,stop.label);
   stop.placeId=result.places[0].placeId;stop.confirmed=true;
  }
 }
 const review=await req(a,root+'/route-review',selection);
 assert.equal(review.canApprove,true);
 await req(b,root+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true},404);
 assert.deepEqual((await req(a,'/me/trips')).trips,[]);
 const saved=await req(a,root+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true},201);
 assert.equal(saved.bookingExecuted,false);
 assert.equal((await req(a,'/itineraries/jobs/'+id)).status,'saved');
 const trip=await req(a,'/trips/'+draft.trip.id);
 assert.equal(trip.trip.days[0].activities[0].start,840);
 assert.deepEqual((await req(b,'/me/trips')).trips,[]);
 await req(b,'/trips/'+draft.trip.id,undefined,404);
 await fixture.runGenerationSchedule();assert.equal(calls,1);
});
