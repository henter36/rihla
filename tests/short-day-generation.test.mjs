import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now,date='2027-01-02';
const requestId='11111111-1111-4111-8111-111111111111';
const raw={requestId,destination:'Synthetic City',startDate:date,endDate:date,planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:1080,end:1170},fixedAppointments:[],consent:true};
const candidate={id:'park',name:'Park',place:'Park',status:'tentative_review_window',planningVisitMinutes:20,planningWindows:{[date]:{start:'18:00',end:'19:30'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]};
test('90-minute requested day is valid; use a reviewed visit if it fits and keep it tentative',()=>{
 const input=normalizeGeneration(raw,{now}),draft=assembleItinerary(input,{activities:[candidate]});
 assert.equal(draft.trip.days[0].end-draft.trip.days[0].start,90);
 assert.equal(draft.coverage.scheduledActivities,1);
 assert.equal(draft.trip.days[0].activities[0].id,'park');
 assert.equal(draft.canApprove,false);
});
test('short empty window is free time with explicit warning, not fabricated coverage or approval',()=>{
 for(const end of [1081,1110,1170]){
  const input=normalizeGeneration({...raw,planning:{...raw.planning,end}},{now}),draft=assembleItinerary(input,{activities:[]});
  assert.equal(draft.coverage.daysWithActivities,0);
  assert.equal(draft.coverage.scheduledActivities,0);
  assert.equal(draft.issues.find(i=>i.code==='SHORT_WINDOW_FREE_TIME')?.blocking,false);
  assert.equal(draft.canApprove,false);
  assert.equal(draft.bookingExecuted,false);
 }
 const ordinary=assembleItinerary(normalizeGeneration({...raw,planning:{...raw.planning,end:1200}},{now}),{activities:[]});
 assert.equal(ordinary.issues.find(i=>i.code==='NO_SCHEDULABLE_ACTIVITY')?.blocking,true);
 assert.equal(ordinary.routeReviewAvailable,false);
});
test('short window protects user appointment even when planning reserve cannot fit; queued draft restores',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});let calls=0;
 const input={...raw,planning:{...raw.planning,end:1110},fixedAppointments:[{date,title:'Fixed',place:'Private venue',start:1085,duration:20}]};
 try{
  const settings={store,clock,durableDrafts:true,researcher:async()=>{calls++;return {activities:[candidate]}}};
  const g=createItineraryGeneration(settings);g.acceptQueued(input);
  const draft=await g.runQueued(requestId),stop=draft.trip.days[0].activities[0];
  assert.equal(stop.id,'user-fixed-1');assert.equal(stop.start,1085);assert.equal(stop.duration,20);
  assert.equal(draft.coverage.scheduledActivities,1);
  assert.ok(draft.issues.some(i=>i.code==='TRANSFER_OR_REST_RESERVE_SHORT'));
  assert.deepEqual(createItineraryGeneration(settings).read(requestId).trip,draft.trip);
  assert.equal(calls,1);assert.equal(store.list().length,0);
 }finally{store.close()}
});
