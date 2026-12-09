import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGeneration} from '../server/itinerary-planner.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {sourceBudgetForTrip} from '../server/research-source-budget.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now;
const requestId='11111111-1111-4111-8111-111111111111';
const days=Array.from({length:14},(_,i)=>new Date(Date.UTC(2027,0,2+i)).toISOString().slice(0,10));
const raw={requestId,destination:'Synthetic City',startDate:days[0],endDate:days.at(-1),planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date:days.at(-1),title:'Private appointment',place:'Private venue',start:900,duration:60}],consent:true};
const cards=days.map((day,i)=>({id:'candidate-'+i,name:'Park '+i,place:'Venue '+i,status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[day]:{start:'10:00',end:'14:00'}},sourceReview:{eligibleDates:[day],excludedDates:[],conflicts:[]},issues:[],fields:[]}));
test('approved 14-day admission retains exact dates and private appointment; 15 days still rejected',()=>{
 const input=normalizeGeneration(raw,{now});
 assert.deepEqual(input.days.map(d=>d.date),days);
 assert.equal(input.days.at(-1).activities[0].start,900);
 assert.ok(!JSON.stringify(input.discoveryInput).includes('Private'));
 assert.equal(sourceBudgetForTrip(input.discoveryInput,{expanded:true}),36);
 assert.throws(()=>normalizeGeneration({...raw,endDate:'2027-01-16'},{now}),{code:'GENERATION_WINDOW_INVALID'});
});
test('14-day queued generation survives coordinator recreation and draft read without repeat research',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});let calls=0;
 try{
  const settings={store,clock,durableDrafts:true,modelBudgetProfile:'expanded_v1',researcher:async input=>{
   calls++;
   assert.equal(input.endDate,days.at(-1));
   assert.ok(!JSON.stringify(input).includes('Private'));
   return {activities:cards,preview:{trip:{days:[]}}};
  }};
  const first=createItineraryGeneration(settings);
  first.acceptQueued(raw);
  const worker=createItineraryGeneration(settings),draft=await worker.runQueued(requestId);
  assert.equal(draft.coverage.totalDays,14);
  assert.equal(draft.coverage.daysWithActivities,14);
  assert.equal(draft.coverage.scheduledActivities,15);
  assert.equal(draft.trip.days.at(-1).activities.find(a=>a.id==='user-fixed-1').start,900);
  const restored=createItineraryGeneration(settings);
  assert.deepEqual(restored.read(requestId).trip,draft.trip);
  assert.equal(await restored.runQueued(requestId),null);
  assert.equal(calls,1);
  assert.equal(store.list().length,0);
  assert.equal(draft.canApprove,false);
 }finally{store.close()}
});
