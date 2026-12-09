import {createRouteReviews,routeReviewTemplate} from '../server/route-review.mjs';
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

function confirmedSelection(template){
 const {canApprove,...selection}=structuredClone(template);
 for(const [dayIndex,day] of selection.days.entries()){
  day.stops=day.stops.map((stop,index)=>({id:stop.id,label:stop.label,confirmed:true,placeId:stop.id==='$start'||stop.id==='$end'?'base':'synthetic-'+dayIndex+'-'+index}));
 }
 return selection;
}
test('14-day expanded coordinator reviews every transition and saves one unchanged schedule on explicit approval',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock}),calls=[];
 try{
  const g=createItineraryGeneration({store,clock,durableDrafts:true,modelBudgetProfile:'expanded_v1',researcher:async()=>({activities:cards,preview:{trip:{days:[]}}}),route:async input=>{
   calls.push(input);return {status:'provider_response',source:'Google Maps',durationMinutes:5};
  }});
  const draft=await g.generate(raw);
  const selection=confirmedSelection(g.template(requestId)),expected=selection.days.flatMap(d=>d.legs).length;
  assert.ok(expected>24);
  const reviewed=await g.review(requestId,selection);
  assert.equal(reviewed.status,'route_review_ready');
  assert.equal(reviewed.legs.length,expected);
  assert.equal(reviewed.requests,calls.length);
  assert.ok(calls.length>24);
  assert.equal(store.list().length,0);
  const saved=g.approve(requestId,{reviewId:reviewed.reviewId,acceptTentativeActivities:true});
  assert.deepEqual(saved.trip.days,draft.trip.days);
  assert.deepEqual(saved.trip.routes,[]);
  assert.equal(saved.bookingExecuted,false);
  assert.equal(store.list().length,1);
 }finally{store.close()}
});
test('long route review counts identical walking queries once but checks every window',async()=>{
 const trip={id:'synthetic',revision:1,routes:[],days:days.map((date,i)=>({id:'d'+i,date,zone:'Europe/Madrid',startPlace:'Base',endPlace:'Base',start:540,end:1200,mode:'walk',activities:[{id:'a'+i,title:'Park',place:'Park',start:600,duration:45}]}))};
 const proposal={baseRevision:1,next:trip,issues:[],affected:trip.days.map(d=>d.id)};
 const selection=confirmedSelection(routeReviewTemplate(trip,proposal));
 for(const day of selection.days){day.stops[1].placeId='park'}
 const calls=[];
 const service=createRouteReviews({clock,longTripBudget:{requests:2,transitions:28},route:async input=>{calls.push(input);return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
 const review=await service.review(trip,'p',proposal,selection,{env:{}});
 assert.equal(review.requests,2);
 assert.equal(review.legs.length,28);
 assert.equal(review.canApprove,true);
 const different=structuredClone(selection);different.days.at(-1).stops[1].placeId='another-park';
 await assert.rejects(service.review(trip,'p2',proposal,different,{env:{}}),{code:'ROUTE_REVIEW_BUDGET_EXCEEDED'});
 assert.equal(calls.length,2);
 const changed=structuredClone(trip);changed.days.at(-1).activities[0].start=541;
 const altered={...proposal,next:changed},shortSelection=confirmedSelection(routeReviewTemplate(changed,altered));
 for(const day of shortSelection.days){day.stops[1].placeId='park'}
 const blocked=await service.review(changed,'p3',altered,shortSelection,{env:{}});
 assert.equal(blocked.canApprove,false);
 assert.equal(blocked.issues[0].code,'ROUTE_ARRIVAL_CONFLICT');
 assert.equal(blocked.issues[0].dayId,changed.days.at(-1).id);
 assert.equal(blocked.reviewId,undefined);
});
