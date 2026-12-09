import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteReviews,routeReviewTemplate,needsRouteReview} from '../server/route-review.mjs';
import {openStore} from '../server/store.mjs';
const date='2027-01-02',now=Date.parse('2027-01-02T07:00:00Z');
const trip={id:'trip',revision:1,days:[{id:'d1',date,zone:'Europe/Madrid',start:540,end:780,startPlace:'Base',endPlace:'Museum',mode:'walk',activities:[{id:'a',title:'Park',place:'Park',start:570,duration:30},{id:'b',title:'Museum',place:'Museum',start:660,duration:30,fixed:true}]}],routes:[]};
const proposal={baseRevision:1,next:trip,issues:[],affected:['d1']};
function fixture(){const s=routeReviewTemplate(trip,proposal);delete s.canApprove;s.days[0].stops.forEach(x=>{x.placeId=x.label;x.confirmed=true});s.days[0].legs[1].mode='transit';return s}
const transit={status:'provider_response',source:'Google Maps',durationMinutes:30,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:'2027-01-02T09:05:00Z',arrivalTime:'2027-01-02T09:30:00Z'},transitLine:{nameShort:'1'}}}]}]};
const walk={status:'provider_response',source:'Google Maps',durationMinutes:10};
const mock=async input=>input.mode==='transit'?transit:walk;
test('mixed walk/transit review binds schedule, uses one reference, saves only user choices',async()=>{const db=openStore(':memory:');try{db.create(trip);const calls=[];const r=createRouteReviews({clock:()=>now,route:async x=>{calls.push(x);return mock(x)}});const result=await r.review(trip,'p',proposal,fixture(),{env:{}});assert.equal(result.canApprove,true);assert.equal(calls.length,2);assert.equal(calls[1].departureTime,'2027-01-02T09:00:00.000Z');const saved=r.approve(trip,'p',proposal,result.reviewId,db.saveRouteReviewed);assert.equal(saved.trip.revision,2);assert.deepEqual(saved.trip.routes,[]);assert.deepEqual(saved.trip.days[0].activities,trip.days[0].activities);assert.equal(db.getModel(trip.id).days[0].items.filter(i=>i.kind==='transition')[1].mode,'transit');assert.ok(!JSON.stringify(db.getModel(trip.id)).includes('provider_estimate_reviewed'));assert.throws(()=>r.approve(trip,'p',proposal,result.reviewId,db.saveRouteReviewed),{code:'ROUTE_REVIEW_REQUIRED'});assert.equal(calls.length,2)}finally{db.close()}});
test('unknown and forged route inputs fail before provider access',async()=>{let calls=0;const r=createRouteReviews({clock:()=>now,route:async()=>{calls++;return walk}});const s=fixture();s.days[0].legs[0].verified=true;await assert.rejects(r.review(trip,'p',proposal,s,{env:{}}),{code:'ROUTE_LEG_SELECTION_INVALID'});delete s.days[0].legs[0].verified;s.days[0].stops[0].confirmed=false;await assert.rejects(r.review(trip,'p',proposal,s,{env:{}}),{code:'ROUTE_PLACE_CONFIRMATION_REQUIRED'});assert.equal(calls,0);assert.throws(()=>r.approve(trip,'p',proposal,'forged',()=>true),{code:'ROUTE_REVIEW_REQUIRED'})});
test('missing transit stop evidence cannot approve despite a duration estimate',async()=>{const r=createRouteReviews({clock:()=>now,route:async()=>walk});const result=await r.review(trip,'p',proposal,fixture(),{env:{}});assert.equal(result.canApprove,false);assert.equal(result.issues[0].code,'TRANSIT_DETAILS_MISSING')});
test('late walking arrival blocks subsequent routing and leaves no reference',async()=>{let calls=0;const r=createRouteReviews({clock:()=>now,route:async()=>{calls++;return {...walk,durationMinutes:50}}});const result=await r.review(trip,'p',proposal,fixture(),{env:{}});assert.equal(result.canApprove,false);assert.equal(result.issues[0].code,'ROUTE_ARRIVAL_CONFLICT');assert.equal(calls,1);assert.equal(result.reviewId,undefined)});
test('reference expires, or is rejected on changed proposal/revision',async()=>{let clock=now;const r=createRouteReviews({clock:()=>clock,route:mock});const result=await r.review(trip,'p',proposal,fixture(),{env:{}});const changed=structuredClone(proposal);changed.next.days[0].activities[0].title='Different';assert.throws(()=>r.approve(trip,'p',changed,result.reviewId,()=>true),{code:'ROUTE_REVIEW_REQUIRED'});assert.throws(()=>r.approve({...trip,revision:2},'p',proposal,result.reviewId,()=>true),{code:'ROUTE_REVIEW_REQUIRED'});clock+=600001;assert.throws(()=>r.approve(trip,'p',proposal,result.reviewId,()=>true),{code:'ROUTE_REVIEW_REQUIRED'})});
test('fixed appointment cannot be changed; legacy cross-location approvals require review',()=>{const changed=structuredClone(proposal);changed.next.days[0].activities[1].start++;assert.throws(()=>routeReviewTemplate(trip,changed),{code:'PROTECTED_ACTIVITY_CHANGED'});assert.equal(needsRouteReview(trip),true)});
test('same display label does not substitute for confirmed place identity',async()=>{const s=fixture();s.days[0].stops[3].placeId='DifferentMuseum';let calls=0;const r=createRouteReviews({clock:()=>now,route:async input=>{calls++;return mock(input)}});const result=await r.review(trip,'p',proposal,s,{env:{}});assert.equal(result.canApprove,true);assert.equal(calls,3)});
test('past departure rejected before any provider call',async()=>{const r=createRouteReviews({clock:()=>now+7200000,route:async()=>{throw Error('unexpected')}});await assert.rejects(r.review(trip,'p',proposal,fixture(),{env:{}}),{code:'ROUTE_DEPARTURE_NOT_FUTURE'})});
test('normal edit invalidates persisted mode choices, note preserves user choices',async()=>{const db=openStore(':memory:');try{db.create(trip);const r=createRouteReviews({clock:()=>now,route:mock});const p=await r.review(trip,'p',proposal,fixture(),{env:{}});r.approve(trip,'p',proposal,p.reviewId,db.saveRouteReviewed);const note=db.addNote(trip.id,{baseRevision:2,dayId:'d1',text:'Bring ticket'},'n');assert.equal(note.model.days[0].items.filter(i=>i.kind==='transition')[1].mode,'transit');assert.equal(db.save({...note.trip,revision:4},3),true);assert.equal(db.getModel(trip.id).days[0].items.filter(i=>i.kind==='transition')[1].modeUserSelected,false)}finally{db.close()}});

test('opt-in comparison suggests a fitting transit alternative without changing or approving schedule',async()=>{
 const calls=[],s=fixture();s.days[0].legs[1].mode='walk';s.compareBlockedMode=true;
 const service=createRouteReviews({clock:()=>now,route:async input=>{
  calls.push(input);
  if(input.mode==='walk')return {...walk,durationMinutes:50};
  const depart=Date.parse(input.departureTime);
  return {status:'provider_response',source:'Google Maps',durationMinutes:15,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'Stop A'},arrivalStop:{name:'Stop B'},departureTime:new Date(depart+60000).toISOString(),arrivalTime:new Date(depart+900000).toISOString()},transitLine:{nameShort:'T1'}}}]}]};
 }});
 const blocked=await service.review(trip,'p',proposal,s,{env:{}});
 assert.equal(blocked.canApprove,false);assert.equal(blocked.reviewId,undefined);assert.equal(blocked.requests,2);
 assert.equal(blocked.modeComparison.selectedMode,'walk');assert.equal(blocked.modeComparison.selectedArrival,595);
 assert.equal(blocked.modeComparison.alternative.mode,'transit');assert.equal(blocked.modeComparison.alternative.fitsWindow,true);
 assert.equal(blocked.modeComparison.alternative.arrival,560);assert.equal(blocked.modeComparison.alternative.transit.boardings[0].line,'T1');
 assert.equal(calls[1].departureTime,'2027-01-02T08:00:00.000Z');
 assert.equal(s.days[0].legs[0].mode,'walk');assert.equal(trip.days[0].activities[0].start,570);
 assert.throws(()=>service.approve(trip,'p',proposal,'forged',()=>true),{code:'ROUTE_REVIEW_REQUIRED'});
});
test('comparison of a late transit leg with walking uses the same stations and scheduled departure',async()=>{
 const s=fixture();s.compareBlockedMode=true;
 const calls=[];
 const service=createRouteReviews({clock:()=>now,route:async input=>{
  calls.push(input);
  return input.mode==='transit'?{...transit,durationMinutes:65}:walk;
 }});
 const blocked=await service.review(trip,'p',proposal,s,{env:{}});
 assert.equal(blocked.requests,3);assert.equal(blocked.canApprove,false);
 assert.equal(blocked.modeComparison.selectedMode,'transit');assert.equal(blocked.modeComparison.alternative.mode,'walk');
 assert.equal(blocked.modeComparison.alternative.fitsWindow,true);assert.equal(blocked.modeComparison.alternative.arrival,615);
 assert.equal(calls[1].originPlaceId,calls[2].originPlaceId);assert.equal(calls[1].destinationPlaceId,calls[2].destinationPlaceId);
});
test('comparison is opt-in and incomplete transit details never count as a fitting alternative',async()=>{
 let calls=0;const service=createRouteReviews({clock:()=>now,route:async input=>{calls++;return input.mode==='walk'?{...walk,durationMinutes:50}:walk}});
 const s=fixture(),first=await service.review(trip,'p',proposal,s,{env:{}});
 assert.equal(first.modeComparison,undefined);assert.equal(calls,1);
 s.compareBlockedMode=true;
 const second=await service.review(trip,'p',proposal,s,{env:{}});
 assert.equal(second.modeComparison.alternative.status,'unavailable');assert.equal(second.modeComparison.alternative.fitsWindow,false);assert.equal(second.modeComparison.alternative.reason,'TRANSIT_DETAILS_MISSING');assert.equal(calls,3);
 s.compareBlockedMode='true';
 await assert.rejects(service.review(trip,'p',proposal,s,{env:{}}),{code:'ROUTE_SELECTION_MISMATCH'});assert.equal(calls,3);
});

test('a saved transit choice survives a later time edit but not a changed endpoint',async()=>{
 const db=openStore(':memory:');
 try{
  db.create(trip);
  const service=createRouteReviews({clock:()=>now,route:mock,listTransportChoices:db.listTransportChoices});
  const p=await service.review(trip,'p',proposal,fixture(),{env:{}});
  service.approve(trip,'p',proposal,p.reviewId,db.saveRouteReviewed);
  const current=db.get(trip.id),next=structuredClone(current);
  next.days[0].activities[0].start+=5;
  const edit={baseRevision:current.revision,next,issues:[],affected:['d1']};
  const template=service.template(current,edit);
  assert.equal(template.days[0].legs[1].mode,'transit');
  assert.equal(template.days[0].legs[0].mode,'walk');
  assert.equal(template.canApprove,false);
  assert.equal(template.days[0].legs[1].departure,605);
  const moved=structuredClone(edit);
  moved.next.days[0].activities[0].place='Different park';
  assert.equal(service.template(current,moved).days[0].legs[1].mode,'walk');
  assert.equal(db.listTransportChoices(trip.id).find(c=>c.mode==='transit').mode,'transit');
  assert.deepEqual(db.listTransportChoices('missing'),[]);
 }finally{db.close()}
});

test('identical provider queries share only one review-local response, with independent time windows',async()=>{
 const current={...structuredClone(trip),days:[{...structuredClone(trip.days[0]),endPlace:'Base'},{...structuredClone(trip.days[0]),id:'d2',date:'2027-01-03',endPlace:'Base',activities:[{id:'a2',title:'Park',place:'Park',start:570,duration:30},{id:'b2',title:'Museum',place:'Museum',start:660,duration:30,fixed:true}]}]};
 const p={baseRevision:1,next:current,issues:[],affected:['d1','d2']};
 function selection(){
  const template=routeReviewTemplate(current,p);delete template.canApprove;
  for(const day of template.days){
   for(const stop of day.stops){stop.placeId=stop.label;stop.confirmed=true;}
  }
  return template;
 }
 const calls=[],service=createRouteReviews({clock:()=>now,route:async input=>{calls.push(input);return walk}});
 const r=await service.review(current,'p',p,selection(),{env:{}});
 assert.equal(r.canApprove,true);
 assert.equal(r.legs.length,6);
 assert.equal(r.requests,3);
 assert.equal(calls.length,3);
 const again=await service.review(current,'p',p,selection(),{env:{}});
 assert.equal(again.requests,3);assert.equal(calls.length,6);
 assert.throws(()=>service.approve(current,'p',p,r.reviewId,()=>true),{code:'ROUTE_REVIEW_REQUIRED'});
 const tight=structuredClone(current);tight.days[1].activities[0].start=550;
 const q={baseRevision:1,next:tight,issues:[],affected:['d1','d2']};
 const chosen=routeReviewTemplate(current,q);delete chosen.canApprove;
 for(const day of chosen.days){
  for(const stop of day.stops){stop.placeId=stop.label;stop.confirmed=true;}
 }
 const blocked=await service.review(current,'q',q,chosen,{env:{}});
 assert.equal(blocked.canApprove,false);
 assert.equal(blocked.issues[0].dayId,'d2');
 assert.equal(blocked.issues[0].code,'ROUTE_ARRIVAL_CONFLICT');
 assert.equal(blocked.requests,3);
});
test('transit queries at different departures are never reused across dates in one review',async()=>{
 const current={...structuredClone(trip),days:[{...structuredClone(trip.days[0]),endPlace:'Base'},{...structuredClone(trip.days[0]),id:'d2',date:'2027-01-03',endPlace:'Base',activities:[{id:'a2',title:'Park',place:'Park',start:570,duration:30},{id:'b2',title:'Museum',place:'Museum',start:660,duration:30,fixed:true}]}]};
 const p={baseRevision:1,next:current,issues:[],affected:['d1','d2']},s=routeReviewTemplate(current,p);delete s.canApprove;
 for(const day of s.days){
  for(const stop of day.stops){stop.placeId=stop.label;stop.confirmed=true;}
  day.legs[1].mode='transit';
 }
 const calls=[],service=createRouteReviews({clock:()=>now,route:async input=>{
  calls.push(input);
  if(input.mode!=='transit')return walk;
  const ms=Date.parse(input.departureTime);
  return {status:'provider_response',source:'Google Maps',durationMinutes:15,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+900000).toISOString()}}}]}]};
 }});
 const r=await service.review(current,'p',p,s,{env:{}});
 assert.equal(r.canApprove,true);assert.equal(r.requests,4);
 const transitCalls=calls.filter(c=>c.mode==='transit');
 assert.equal(transitCalls.length,2);
 assert.notEqual(transitCalls[0].departureTime,transitCalls[1].departureTime);
});

test('a stalled adapter is aborted at the existing departure deadline and releases the review slot',async()=>{
 const near=Date.parse('2027-01-02T08:00:00Z')-100;
 let stalled=true,seenSignal;
 const service=createRouteReviews({clock:()=>stalled?near:now,route:async (input,{signal})=>{
  if(stalled){seenSignal=signal;return new Promise(()=>{})}
  return mock(input);
 }});
 await assert.rejects(service.review(trip,'p',proposal,fixture(),{env:{}}),{code:'ROUTE_REVIEW_EXPIRED'});
 assert.equal(seenSignal.aborted,true);
 stalled=false;
 const result=await service.review(trip,'p',proposal,fixture(),{env:{}});
 assert.equal(result.canApprove,true);
});
test('a failed route stops the review without repeated requests or approval',async()=>{
 const calls=[],service=createRouteReviews({clock:()=>now,route:async input=>{
  calls.push(input);
  throw Object.assign(new Error('synthetic failure'),{code:'PROVIDER_UNAVAILABLE'});
 }});
 const result=await service.review(trip,'p',proposal,fixture(),{env:{}});
 assert.equal(result.canApprove,false);
 assert.equal(result.requests,1);
 assert.equal(result.reviewId,undefined);
 assert.equal(calls.length,1);
});
