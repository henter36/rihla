import test from 'node:test';
import assert from 'node:assert/strict';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openStore} from '../server/store.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),date='2027-01-02',id='11111111-1111-4111-8111-111111111111';
const raw={requestId:id,destination:'Synthetic City',startDate:date,endDate:date,planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Appointment',place:'Fixed venue',start:840,duration:60}],activityPreferences:{maxDailyActivities:2,interests:['nature']},consent:true};
const card=(id,name,window={start:'09:30',end:'16:00'})=>({id,name,place:'Venue '+id,status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[date]:window},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[{url:'https://example.org/'+id,field:'venue',value:'Venue '+id}]});
const records=[card('park','Nature park'),card('museum','Museum'),{...card('closed','Closed workshop'),sourceReview:{eligibleDates:[date],excludedDates:[date],conflicts:[]}}, {...card('pending','Festival'),status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']},card('short','Short visit',{start:'09:30',end:'09:45'})];
const research=async()=>({activities:records,preview:{trip:{days:[]}}});
const list={kind:'replacement-options',baseRevision:1,activityId:'park'};
test('replacement options only include reviewed same-date candidates; acceptance preserves every other visit and requires fresh route review',async()=>{
 const store=openStore(':memory:');let calls=0;
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:research,route:async()=>{calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
  const draft=await g.generate(raw),before=structuredClone(draft.trip);
  assert.deepEqual(before.days[0].activities.map(a=>a.id),['park','user-fixed-1']);
  const options=await g.editPreview(id,list);
  assert.equal(options.status,'replacement_options');assert.deepEqual(options.options.map(x=>x.candidateId),['museum']);assert.ok(options.options.every(x=>!x.proposal));
  assert.equal(options.options[0].start,before.days[0].activities[0].start);
  assert.equal(options.options[0].neighborStraightLineMeters,null);assert.equal(options.options[0].routeCheck.status,'conditional');assert.equal(options.routeRequests,0);
  assert.throws(()=>g.editPreview(id,{...list,activityId:'user-fixed-1'}),{code:'EDIT_PROTECTED_ACTIVITY'});
  assert.throws(()=>g.editPreview(id,{...list,kind:'replace',candidateId:'pending'}),{code:'EDIT_REPLACEMENT_UNAVAILABLE'});
  const preview=g.editPreview(id,{...list,kind:'replace',candidateId:'museum'});
  assert.equal(preview.status,'replacement_preview');assert.equal(preview.canApprove,false);assert.equal(preview.saved,false);
  assert.deepEqual(g.read(id).trip,before);assert.equal(calls,0);assert.equal(store.list().length,0);
  const edited=g.editAccept(id,{editId:preview.editId,baseRevision:1});
  assert.equal(edited.trip.revision,2);assert.deepEqual(edited.trip.days[0].activities.map(a=>a.id),['museum','user-fixed-1']);
  assert.deepEqual(edited.trip.days[0].activities[1],before.days[0].activities[1]);
  assert.ok(!edited.withheld.some(x=>x.activityId==='museum'));assert.ok(edited.withheld.some(x=>x.activityId==='park'&&x.reason==='REPLACED_BY_TRAVELER'));
  assert.throws(()=>g.editAccept(id,{editId:preview.editId,baseRevision:1}),{code:'GENERATION_EDIT_STALE'});
  const s=g.template(id);delete s.canApprove;for(const d of s.days)for(const p of d.stops){p.placeId=p.label.replace(/ /g,'-');p.confirmed=true}
  const reviewed=await g.review(id,s);assert.equal(reviewed.canApprove,true);
  assert.equal(store.list().length,0);assert.equal(g.approve(id,{reviewId:reviewed.reviewId,acceptTentativeActivities:true}).bookingExecuted,false);
  assert.equal(store.list().length,1);
 }finally{store.close()}
});
test('candidate withdrawn after preview cannot be accepted, and no replacement is invented',async()=>{
 const store=openStore(':memory:'),excluded=new Set();
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:research,recommendationGate:{research:c=>excluded.has(c.id)?'excluded':'not_excluded'}});
  const draft=await g.generate(raw);
  const preview=g.editPreview(id,{...list,kind:'replace',candidateId:'museum'});
  excluded.add('museum');
  assert.throws(()=>g.editAccept(id,{editId:preview.editId,baseRevision:1}),{code:'GENERATION_RECOMMENDATION_REVIEW_REQUIRED'});
  assert.deepEqual(g.read(id).trip,draft.trip);
  assert.equal((await g.editPreview(id,list)).options.length,0);
 }finally{store.close()}
});

test('replacement listing estimates published candidate routes after a validated route selection, without changing the schedule',async()=>{
 const store=openStore(':memory:');let calls=0;
 const published={...records[1],identity:{activityId:'museum',venueName:'Venue museum',locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:'Venue museum',pointKind:'published_location_not_verified_entrance',point:{latitude:41.98,longitude:2.82},sources:[{url:'https://example.org/museum'}]}]}};
 const evidence=[records[0],published,...records.slice(2)];
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:evidence,preview:{trip:{days:[]}}}),route:async()=>{calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
  const draft=await g.generate(raw);
  const unknown=await g.editPreview(id,list);assert.equal(unknown.routeRequests,0);assert.equal(unknown.options[0].routeCheck.status,'conditional');
  const s=g.template(id);delete s.canApprove;
  for(const day of s.days){for(const stop of day.stops){stop.placeId=stop.label.replaceAll(' ','-');stop.confirmed=true;}}
  const review=await g.review(id,s);assert.equal(review.canApprove,true);
  const before=calls,r=await g.editPreview(id,list);assert.equal(r.routeRequests,calls-before);assert.ok(r.routeRequests>0);
  assert.equal(r.options[0].routeCheck.status,'day_route_estimate_fits');assert.equal(r.options[0].routeCheck.reason,'PUBLISHED_POINT_REVIEW_REQUIRED');
  assert.equal(typeof r.options[0].routeCheck.dayTravelDeltaMinutes,'number');assert.equal(r.canApprove,false);assert.deepEqual(g.read(id).trip,draft.trip);assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('replacement retimes a reachable published candidate and previews the offered time without moving fixed visits',async()=>{
 const store=openStore(':memory:');
 const published={...records[1],identity:{activityId:'museum',venueName:'Venue museum',locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:'Venue museum',pointKind:'published_location_not_verified_entrance',point:{latitude:41.98,longitude:2.82},sources:[{url:'https://example.org/museum'}]}]}};
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:[records[0],published,...records.slice(2)],preview:{trip:{days:[]}}}),route:async x=>({status:'provider_response',source:'Google Maps',durationMinutes:x.destinationPoint?55:5})});
  const draft=await g.generate(raw),old=draft.trip.days[0].activities[0],s=g.template(id);delete s.canApprove;
  for(const day of s.days){for(const stop of day.stops){stop.placeId=stop.label.replaceAll(' ','-');stop.confirmed=true;}}
  assert.equal((await g.review(id,s)).canApprove,true);
  const result=await g.editPreview(id,list),card=result.options[0];
  assert.equal(card.routeCheck.status,'day_route_estimate_fits');assert.ok(card.start>old.start);
  const preview=g.editPreview(id,{...list,kind:'replace',candidateId:'museum'});
  assert.equal(preview.candidate.start,card.start);
  assert.equal(preview.proposal.next.days[0].activities.find(a=>a.id==='museum').start,card.start);
  assert.deepEqual(preview.proposal.next.days[0].activities.find(a=>a.fixed),draft.trip.days[0].activities.find(a=>a.fixed));
  assert.deepEqual(g.read(id).trip,draft.trip);assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('focused replacement automatically fills an empty reviewed list, coalesces repeated requests, and preserves the trip',async()=>{
 const store=openStore(':memory:');let calls=0;
 const context={destination:raw.destination,hosts:new Set(['example.org']),inspection:{pages:[]}};
 const existing=[records[0],...records.slice(2)];
 const fresh=card('replacement-1','New nature garden');
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:existing,preview:{trip:{days:[]}},verificationContext:context}),focusedResearch:async({target})=>{
   calls++;
   assert.equal(target.input.startDate,date);
   assert.ok(!JSON.stringify(target).includes('Fixed venue'));
   return {status:'focused_replacement_reviewed',records:[fresh,{...card('replacement-2','Unverified event'),status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']}],verificationContext:context};
  }});
  const draft=await g.generate(raw),[first,second]=await Promise.all([g.editPreview(id,list),g.editPreview(id,list)]);
  assert.equal(calls,1);
  assert.deepEqual(first.options.map(o=>o.candidateId),['replacement-1']);
  assert.deepEqual(second.options,first.options);
  assert.equal((await g.editPreview(id,list)).options[0].candidateId,'replacement-1');
  assert.equal(calls,1);
  const preview=g.editPreview(id,{...list,kind:'replace',candidateId:'replacement-1'});
  assert.equal(preview.canApprove,false);
  assert.deepEqual(g.read(id).trip,draft.trip);
  assert.equal(store.list().length,0);
  assert.deepEqual(preview.proposal.next.days[0].activities.find(a=>a.fixed),draft.trip.days[0].activities.find(a=>a.fixed));
 }finally{store.close()}
});
test('empty focused discovery is not retried for the same gap in the same draft',async()=>{
 const store=openStore(':memory:');let calls=0;
 const context={destination:raw.destination,hosts:new Set(['example.org']),inspection:{pages:[]}};
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:[records[0]],preview:{trip:{days:[]}},verificationContext:context}),focusedResearch:async()=>{
   calls++;return {status:'focused_replacement_unavailable',records:[]};
  }});
  await g.generate(raw);
  assert.equal((await g.editPreview(id,list)).options.length,0);
  assert.equal((await g.editPreview(id,list)).options.length,0);
  assert.equal(calls,1);
 }finally{store.close()}
});

test('when the existing replacement has a route conflict, search the gap and compare the new candidate with the same route reader',async()=>{
 const store=openStore(':memory:'),keys=[];
 const context={destination:raw.destination,hosts:new Set(['example.org']),inspection:{pages:[]}};
 let searches=0;
 const published=(c,latitude)=>({...c,identity:{activityId:c.id,venueName:c.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:c.place,pointKind:'published_location_not_verified_entrance',point:{latitude,longitude:2.82},sources:[{url:'https://example.org/'+c.id}]}]}});
 const far=published(records[1],41.98),near=published(card('replacement-1','Nearby nature garden'),42);
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:[records[0],far],preview:{trip:{days:[]}},verificationContext:context}),focusedResearch:async()=>{
   searches++;
   return {status:'focused_replacement_reviewed',records:[near],verificationContext:context};
  },route:async x=>{
   keys.push(JSON.stringify(x));
   const blocked=x.originPoint?.latitude===41.98||x.destinationPoint?.latitude===41.98;
   return {status:'provider_response',source:'Google Maps',durationMinutes:blocked?1200:5};
  }});
  const draft=await g.generate(raw),s=g.template(id);delete s.canApprove;
  for(const day of s.days){
   for(const stop of day.stops){stop.placeId=stop.label.replaceAll(' ','-');stop.confirmed=true;}
  }
  assert.equal((await g.review(id,s)).canApprove,true);
  keys.length=0;
  const result=await g.editPreview(id,list);
  assert.equal(searches,1);
  assert.equal(result.options[0].candidateId,'replacement-1');
  assert.equal(result.options[0].routeCheck.status,'day_route_estimate_fits');
  assert.equal(result.routeRequests,keys.length);
  assert.equal(new Set(keys).size,keys.length);
  assert.ok(result.routeRequests<=24);
  assert.equal(result.saved,false);
  assert.deepEqual(g.read(id).trip,draft.trip);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('focused discovery can offer a reviewed fixed session at its exact time and protect it after explicit edit acceptance',async()=>{
 const store=openStore(':memory:');
 const context={destination:raw.destination,hosts:new Set(['example.org']),inspection:{pages:[]}};
 const session={...card('replacement-1','Local workshop',{start:'12:00',end:'12:45'}),planningWindowBasis:'fixed_session'};
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>({activities:[records[0]],preview:{trip:{days:[]}},verificationContext:context}),focusedResearch:async()=>({status:'focused_replacement_reviewed',records:[session],verificationContext:context})});
  const draft=await g.generate(raw),options=await g.editPreview(id,list);
  assert.deepEqual(options.options.map(o=>[o.candidateId,o.start,o.duration]),[['replacement-1',720,45]]);
  const preview=g.editPreview(id,{...list,kind:'replace',candidateId:'replacement-1'});
  assert.equal(preview.canApprove,false);
  assert.equal(preview.proposal.next.days[0].activities.find(a=>a.id==='replacement-1').fixed,true);
  assert.deepEqual(g.read(id).trip,draft.trip);
  const accepted=g.editAccept(id,{editId:preview.editId,baseRevision:1});
  assert.equal(accepted.routeReviewAvailable,true);
  assert.equal(accepted.trip.days[0].activities.find(a=>a.id==='replacement-1').fixed,true);
  assert.deepEqual(accepted.trip.days[0].activities.find(a=>a.id==='user-fixed-1'),draft.trip.days[0].activities.find(a=>a.id==='user-fixed-1'));
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('edited generation draft carries only unchanged confirmed IDs and chosen modes within the review lifetime',async()=>{
 const store=openStore(':memory:');let time=now,calls=0;
 try{
  const g=createItineraryGeneration({store,clock:()=>time,researcher:research,route:async x=>{
   calls++;
   const ms=Date.parse(x.departureTime);
   return {status:'provider_response',source:'Google Maps',durationMinutes:5,...(x.mode==='transit'?{legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+5*60000).toISOString()}}}]}]}:{})};
  }});
  const draft=await g.generate(raw),s=g.template(id);delete s.canApprove;
  for(const stop of s.days[0].stops){stop.placeId=stop.label.replaceAll(' ','-');stop.confirmed=true;}
  const first=s.days[0].stops[0];delete first.placeId;first.point={latitude:41.98,longitude:2.82};
  s.days[0].legs.at(-1).mode='transit';
  assert.equal((await g.review(id,s)).canApprove,true);
  const oldCalls=calls;
  const edit=g.editPreview(id,{...list,kind:'replace',candidateId:'museum'});
  const edited=g.editAccept(id,{editId:edit.editId,baseRevision:1}),view=g.template(id);
  assert.equal(edited.trip.revision,2);
  assert.equal(view.days[0].stops[0].savedPlaceId,undefined);
  assert.equal(view.days[0].stops.find(x=>x.label==='Venue museum').savedPlaceId,undefined);
  assert.equal(view.days[0].stops.find(x=>x.label==='Fixed venue').savedPlaceId,'Fixed-venue');
  assert.equal(view.days[0].stops.at(-1).savedPlaceId,'Base');
  assert.equal(view.days[0].legs.at(-1).mode,'transit');
  assert.ok(view.days[0].stops.every(x=>x.confirmed===false));
  assert.equal(calls,oldCalls);
  assert.equal(store.list().length,0);
  assert.deepEqual(edited.trip.days[0].activities.find(a=>a.fixed),draft.trip.days[0].activities.find(a=>a.fixed));
  time+=11*60000;
  const expired=g.template(id);
  assert.ok(expired.days[0].stops.every(x=>x.savedPlaceId===undefined));
  assert.ok(expired.days[0].legs.every(x=>x.mode==='walk'));
 }finally{store.close()}
});

test('second replacement after a draft edit compares fresh routes using only still-matching selected place IDs',async()=>{
 const store=openStore(':memory:');let time=now;const calls=[];
 const fresh=card('replacement-1','Local garden');
 const published={...fresh,identity:{activityId:fresh.id,venueName:fresh.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:fresh.place,pointKind:'published_location_not_verified_entrance',point:{latitude:41.98,longitude:2.82},sources:[{url:'https://example.org/'+fresh.id}]}]}};
 try{
  const g=createItineraryGeneration({store,clock:()=>time,researcher:async()=>({activities:[records[0],records[1],published],preview:{trip:{days:[]}}}),route:async x=>{calls.push(x);return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
  const draft=await g.generate(raw),s=g.template(id);delete s.canApprove;
  for(const stop of s.days[0].stops){stop.placeId=stop.label.replaceAll(' ','-');stop.confirmed=true}
  const original=await g.review(id,s);
  assert.equal(original.canApprove,true);
  const edit=g.editPreview(id,{...list,kind:'replace',candidateId:'museum'});
  const accepted=g.editAccept(id,{editId:edit.editId,baseRevision:1});
  assert.equal(accepted.trip.revision,2);
  assert.throws(()=>g.approve(id,{reviewId:original.reviewId,acceptTentativeActivities:true}),{code:'ROUTE_REVIEW_REQUIRED'});
  calls.length=0;
  const next={kind:'replacement-options',activityId:'museum',baseRevision:2};
  const result=await g.editPreview(id,next);
  assert.equal(result.options.find(o=>o.candidateId===fresh.id).routeCheck.status,'day_route_estimate_fits');
  assert.ok(calls.length>0);
  assert.equal(result.routeRequests,calls.length);
  assert.ok(!calls.some(x=>[x.originPlaceId,x.destinationPlaceId].includes('Venue-park')));
  assert.deepEqual(g.read(id).trip,accepted.trip);
  assert.deepEqual(accepted.trip.days[0].activities.find(a=>a.fixed),draft.trip.days[0].activities.find(a=>a.fixed));
  assert.equal(store.list().length,0);
  time+=11*60000;calls.length=0;
  const expired=await g.editPreview(id,next);
  assert.equal(expired.options.find(o=>o.candidateId===fresh.id).routeCheck.reason,'PLACE_SELECTION_REQUIRED');
  assert.equal(calls.length,0);
 }finally{store.close()}
});
