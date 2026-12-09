// Synthetic HTTP acceptance: long profile is selected by the trusted host only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from '../server/index.mjs';
import {openStore} from '../server/store.mjs';
const clock=()=>Date.parse('2027-01-01T00:00:00Z');
const dates=Array.from({length:14},(_,i)=>new Date(Date.UTC(2027,0,2+i)).toISOString().slice(0,10));
const cards=dates.map((date,i)=>({id:'venue-'+i,name:'Park '+i,place:'Venue '+i,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:{[date]:{start:'10:00',end:'14:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]}));
const token='synthetic-long-trip-http-token';
function selectionFor(template){
 return {tripId:template.tripId,baseRevision:template.baseRevision,fingerprint:template.fingerprint,days:template.days.map((day,index)=>({...day,stops:day.stops.map((s,j)=>({id:s.id,label:s.label,placeId:s.id==='$start'||s.id==='$end'?'base':'venue-'+index+'-'+j,confirmed:true}))}))};
}
async function exercise(profile){
 const store=openStore(':memory:'),routes=[];
 const server=createServer({store,token,env:{},planningClock:clock,...(profile?{generationModelBudgetProfile:profile}:{}),generationResearcher:async()=>({activities:cards,preview:{trip:{days:[]}}}),generationRoute:async input=>{routes.push(input);return {status:'provider_response',source:'Google Maps',durationMinutes:5}},fetcher:async()=>{throw new Error('Unexpected network')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function req(path,data){
   const res=await fetch(base+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
   return {status:res.status,data:await res.json()};
  }
  const {data:{requestId}}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw={requestId,destination:'Synthetic City',startDate:dates[0],endDate:dates.at(-1),planning:{basePlace:'Lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[],consent:true};
  const {status,data:draft}=await req('/itineraries/generate',raw);
  assert.equal(status,200);
  assert.equal(draft.coverage.daysWithActivities,14);
  const {data:template}=await req(path+'/route-review');
  const selection=selectionFor(template);
  assert.equal(selection.days.length,14);
  assert.equal(selection.days.flatMap(d=>d.legs).length,28);
  const result=await req(path+'/route-review',selection);
  assert.equal(store.list().length,0);
  if(!profile){
   assert.ok(result.status>=400);
   assert.equal(routes.length,0);
   return;
  }
  assert.equal(result.status,200);
  assert.equal(result.data.canApprove,true);
  assert.equal(result.data.legs.length,28);
  assert.equal(result.data.requests,28);
  assert.equal(routes.length,28);
  const saved=await req(path+'/approve',{reviewId:result.data.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.status,201);
  assert.deepEqual(saved.data.trip.days,draft.trip.days);
  assert.deepEqual(saved.data.trip.routes,[]);
  assert.equal(saved.data.bookingExecuted,false);
  assert.equal(store.list().length,1);
 }finally{await new Promise(resolve=>server.close(resolve));store.close()}
}
test('legacy HTTP host keeps the existing route budget before contacting a provider',()=>exercise());
test('trusted expanded HTTP host reviews all 14 days and saves only after approval',()=>exercise('expanded_v1'));
