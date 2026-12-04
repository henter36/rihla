import test from 'node:test';
import assert from 'node:assert/strict';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openStore} from '../server/store.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),date='2027-01-02',id='11111111-1111-4111-8111-111111111111';
const input={requestId:id,destination:'Synthetic City',startDate:date,endDate:date,planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Appointment',place:'Fixed venue',start:840,duration:60}],consent:true};
const card={id:'park',name:'Park',place:'Park venue',status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[date]:{start:'09:30',end:'13:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[{url:'https://example.org/event',field:'venue',value:'Park venue'}]};
const result={activities:[card],preview:{trip:{days:[]}}};
function selection(g,mixed=false){
 const s=g.template(id);delete s.canApprove;
 for(const d of s.days)for(const x of d.stops){x.placeId=x.label.replace(/ /g,'-');x.confirmed=true}
 if(mixed)s.days[0].legs[1].mode='transit';return s;
}
test('blocked measured walking leg proposes a time shift; explicit acceptance requires fresh review and keeps fixed appointment',async()=>{
 const store=openStore(':memory:');let calls=0;
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>result,route:async x=>{calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId==='Base'?50:5}}});
  const draft=await g.generate(input),before=structuredClone(draft.trip),blocked=await g.review(id,selection(g));
  assert.equal(blocked.status,'route_review_blocked');assert.equal(blocked.blockedLeg.durationMinutes,50);
  assert.equal(blocked.repair.status,'route_repair_preview');assert.equal(blocked.repair.changes[0].from,570);assert.equal(blocked.repair.changes[0].to,595);
  assert.deepEqual(g.read(id).trip,before);assert.equal(calls,1);assert.equal(store.list().length,0);
  const next=g.editAccept(id,{editId:blocked.repair.editId,baseRevision:1});
  assert.equal(next.trip.revision,2);assert.equal(next.trip.days[0].activities.find(a=>a.id==='park').start,595);
  assert.deepEqual(next.trip.days[0].activities.find(a=>a.fixed),before.days[0].activities.find(a=>a.fixed));
  assert.throws(()=>g.editAccept(id,{editId:blocked.repair.editId,baseRevision:1}),{code:'GENERATION_EDIT_STALE'});
  assert.equal(store.list().length,0);
  const reviewed=await g.review(id,selection(g));assert.equal(reviewed.canApprove,true);
  const saved=g.approve(id,{reviewId:reviewed.reviewId,acceptTentativeActivities:true});assert.equal(saved.bookingExecuted,false);assert.equal(store.list().length,1);
 }finally{store.close()}
});
test('insufficient opening window or mixed transit mode does not invent a feasible repair',async()=>{
 for(const mixed of [false,true]){
  const store=openStore(':memory:');try{
   const narrowed={...card,planningWindows:{[date]:{start:'09:30',end:mixed?'13:00':'10:15'}}};
   const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({...result,activities:[narrowed]}),route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:50})});
   const draft=await g.generate(input),r=await g.review(id,selection(g,mixed));
   assert.equal(r.status,'route_review_blocked');assert.equal(r.repair,undefined);assert.deepEqual(g.read(id).trip,draft.trip);assert.equal(store.list().length,0);
  }finally{store.close()}
 }
});

test('when shifting time cannot fit, adjacent flexible reorder avoids the blocked edge and still requires review',async()=>{
 const store=openStore(':memory:');let calls=0;
 try{
  const first={...card,planningVisitMinutes:30,planningWindows:{[date]:{start:'10:00',end:'12:00'}}};
  const second={...card,id:'museum',name:'Museum',place:'Museum venue',planningVisitMinutes:30,planningWindows:{[date]:{start:'09:00',end:'16:00'}}};
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({...result,activities:[first,second]}),route:async x=>{
   calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:x.originPlaceId==='Base'&&x.destinationPlaceId==='Park-venue'?150:5};
  }});
  const draft=await g.generate(input),before=structuredClone(draft.trip);
  assert.deepEqual(before.days[0].activities.map(a=>a.id),['park','museum','user-fixed-1']);
  const blocked=await g.review(id,selection(g));
  assert.equal(blocked.status,'route_review_blocked');assert.equal(blocked.repair.kind,'station_reorder');
  assert.equal(blocked.repair.canApprove,false);assert.equal(blocked.repair.routeRequests,0);assert.ok(blocked.repair.unreviewedLegs>0);
  assert.deepEqual(blocked.repair.afterOrder.map(a=>a.activityId),['museum','park','user-fixed-1']);
  assert.deepEqual(g.read(id).trip,before);assert.equal(calls,1);assert.equal(store.list().length,0);
  const next=g.editAccept(id,{editId:blocked.repair.editId,baseRevision:1});
  assert.deepEqual(next.trip.days[0].activities.map(a=>a.id),['museum','park','user-fixed-1']);
  const park=next.trip.days[0].activities.find(a=>a.id==='park');assert.ok(park.start>=600&&park.start+park.duration<=720);
  assert.deepEqual(next.trip.days[0].activities.find(a=>a.fixed),before.days[0].activities.find(a=>a.fixed));
  assert.equal(next.trip.revision,2);assert.equal(store.list().length,0);
  const reviewed=await g.review(id,selection(g));assert.equal(reviewed.canApprove,true);
  assert.equal(g.approve(id,{reviewId:reviewed.reviewId,acceptTentativeActivities:true}).bookingExecuted,false);
 }finally{store.close()}
});
test('reorder cannot cross a protected stop or violate the narrow opening window',async()=>{
 const store=openStore(':memory:');
 try{
  const first={...card,planningVisitMinutes:30,planningWindows:{[date]:{start:'10:00',end:'10:30'}}};
  const second={...card,id:'museum',name:'Museum',place:'Museum venue',planningVisitMinutes:30,planningWindows:{[date]:{start:'15:00',end:'17:00'}}};
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({...result,activities:[first,second]}),route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:150})});
  const draft=await g.generate(input);assert.deepEqual(draft.trip.days[0].activities.map(a=>a.id),['park','user-fixed-1','museum']);
  const blocked=await g.review(id,selection(g));assert.equal(blocked.status,'route_review_blocked');assert.equal(blocked.repair,undefined);
  assert.deepEqual(g.read(id).trip,draft.trip);
 }finally{store.close()}
});
