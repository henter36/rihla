// Synthetic HTTP acceptance: long profile is selected by the trusted host only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createServer} from '../server/index.mjs';
import {openStore} from '../server/store.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {makeTripRecord} from '../server/trip-model.mjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
import em from '../mobile/ui/edit-model.cjs';
import ap from '../mobile/ui/auto-places.cjs';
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

test('expanded HTTP generation saves 84 choices and a partial edit retains the other 78',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock}),calls=[];
 const route=async input=>{
  calls.push(input);
  if(input.mode==='transit'){
   const ms=Date.parse(input.departureTime);
   return {status:'provider_response',source:'Google Maps',durationMinutes:5,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+300000).toISOString()}}}]}]};
  }
  return {status:'provider_response',source:'Google Maps',durationMinutes:5};
 };
 const server=createServer({store,token,env:{},planningClock:clock,requestAuthorized:()=>true,generationModelBudgetProfile:'expanded_v1',generationResearcher:async()=>({activities:[],preview:{trip:{days:[]}}}),generationRoute:route,routeReviewRoute:route,fetcher:async()=>{throw new Error('Unexpected network')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
  async function req(path,data){
   const res=await fetch(base+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
   const value=await res.json();assert.ok(res.ok,JSON.stringify(value).slice(0,500));return value;
  }
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const fixedAppointments=dates.flatMap(date=>Array.from({length:5},(_,i)=>({date,title:'Appointment '+i,place:'Place '+i,start:600+i*90,duration:30})));
  const draft=await req('/itineraries/generate',{requestId,destination:'Synthetic City',startDate:dates[0],endDate:dates.at(-1),planning:{basePlace:'Lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments,consent:true});
  assert.equal(draft.coverage.scheduledActivities,70);
  const template=await req(path+'/route-review'),selection=selectionFor(template);
  for(const day of selection.days){day.stops=day.stops.map((s,j)=>({...s,placeId:s.id==='$start'||s.id==='$end'?'base':'same-venue-'+j}))}
  const review=await req(path+'/route-review',selection);
  assert.equal(review.canApprove,true);
  assert.equal(review.legs.length,84);
  assert.equal(review.requests,6);
  assert.equal(calls.length,6);
  assert.equal(store.list().length,0);
  const saved=await req(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true}),id=saved.trip.id,tripPath='/trips/'+id;
  const initial=store.listTransportChoices(id);
  assert.equal(initial.length,84);
  assert.equal(store.listConfirmedPlaces(id).length,98);
  assert.deepEqual(saved.trip.days,draft.trip.days);
  assert.deepEqual(saved.trip.routes,[]);
  assert.throws(()=>makeTripRecord(saved.trip,[],[...initial,initial[0]]),{code:'TRIP_TRANSPORT_CHOICES_INVALID'});
  assert.throws(()=>makeTripRecord(saved.trip,[],[initial[0],initial[0]]),{code:'TRIP_TRANSPORT_CHOICES_INVALID'});
  const recheck=await req(tripPath+'/route-recheck',{baseRevision:saved.trip.revision});
  const savedSelection=selectionFor(recheck.template);
  for(const [di,day] of savedSelection.days.entries())day.stops=recheck.template.days[di].stops.map(s=>({id:s.id,label:s.label,confirmed:true,placeId:s.savedPlaceId}));
  const full=await req(tripPath+'/proposals/'+recheck.id+'/route-review',savedSelection);
  assert.equal(full.canApprove,true);assert.equal(full.legs.length,84);assert.equal(full.requests,6);assert.equal(calls.length,12);
  const proposal=await req(tripPath+'/proposals',{kind:'delay',day:'d1',minutes:5});
  assert.deepEqual(proposal.affected,['d1']);
  const editPath=tripPath+'/proposals/'+proposal.id,editTemplate=await req(editPath+'/route-review');
  assert.equal(editTemplate.days.length,1);
  const edit=selectionFor(editTemplate);
  edit.days[0].stops=editTemplate.days[0].stops.map(s=>({id:s.id,label:s.label,confirmed:true,placeId:s.savedPlaceId}));
  edit.days[0].legs[0].mode='transit';
  const checked=await req(editPath+'/route-review',edit);
  assert.equal(checked.canApprove,true);
  assert.equal(checked.requests,6);assert.equal(calls.length,18);
  await req(editPath+'/route-approve',{reviewId:checked.reviewId});
  const retained=store.listTransportChoices(id);
  assert.equal(retained.length,84);
  assert.deepEqual(retained.filter(c=>c.dayId!=='d1'),initial.filter(c=>c.dayId!=='d1'));
  assert.equal(retained.find(c=>c.transitionId===edit.days[0].legs[0].transitionId).mode,'transit');
  assert.equal(store.listConfirmedPlaces(id).length,98);
  const model=await req(tripPath+'/model');
  assert.equal(model.days.length,14);
  assert.equal(model.days.flatMap(d=>d.items).filter(item=>item.kind==='transition').length,84);
  assert.equal(store.get(id).revision,saved.trip.revision+1);
 }finally{await new Promise(resolve=>server.close(resolve));store.close()}
});

test('14-day device fixture prepares stations, saves lodging and reuses choices for one edited day',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port,headers={Authorization:'Bearer '+f.token,'Content-Type':'application/json'};
  async function req(path,data){
   const res=await fetch(base+path,{headers,...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
   const value=await res.json();assert.ok(res.ok,JSON.stringify(value).slice(0,500));return value;
  }
  const days=Array.from({length:14},(_,i)=>new Date(Date.now()+(i+3)*86400000).toISOString().slice(0,10));
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw={requestId,destination:'اختبار رحلة طويلة',startDate:days[0],endDate:days.at(-1),planning:{basePlace:'fixture-base',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date:days.at(-1),title:'موعد ثابت أخير',place:'fixture-fixed',start:840,duration:30}],consent:true};
  const draft=await req('/itineraries/generate',raw);
  assert.equal(draft.coverage.daysWithActivities,14);
  assert.equal(draft.coverage.scheduledActivities,15);
  assert.equal(draft.model.lodgingPlan.status,'user_planned');
  assert.equal(draft.model.lodgingPlan.stays[0].checkOutDate,days.at(-1));
  const template=await req(path+'/route-review');
  const prepared=await ap.prepare({template,selection:em.routeSelection(template),chosen:{}},raw.destination,async()=>{throw new Error('unexpected mobile fallback for prepared fixture places')});
  const selection=prepared.route.selection;
  const matched=template.days.flatMap((day,di)=>day.stops.map((stop,si)=>({stop,selected:selection.days[di].stops[si]}))).filter(({stop})=>stop.proposedPlace?.match==='matched'&&stop.searchOutcome!=='incomplete');
  assert.ok(matched.length>0,'fixture must exercise automatic station preparation');
  for(const {stop,selected} of matched){
   assert.equal(selected.confirmed,true,stop.label);
   assert.equal(selected.placeId,stop.proposedPlace.placeId,stop.label);
  }
  for(const [di,day] of selection.days.entries())for(const [si,stop] of day.stops.entries()){
   if(stop.confirmed)continue;
   const candidate=ap.serverOptions(template.days[di].stops[si])[0];
   assert.ok(candidate,stop.label);stop.placeId=candidate.placeId;stop.confirmed=true;
  }
  assert.equal(selection.days.length,14);
  assert.equal(selection.days.flatMap(d=>d.stops).length,43);
  const review=await req(path+'/route-review',selection);
  assert.equal(review.canApprove,true);
  assert.equal(review.legs.length,29);
  assert.equal((await req('/trips')).length,1);
  const saved=await req(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.bookingExecuted,false);assert.equal(saved.availabilityConfirmed,false);
  assert.deepEqual(saved.trip.lodgingPlan,draft.trip.lodgingPlan);
  assert.equal(saved.trip.days.at(-1).activities.find(a=>a.fixed).start,840);
  const tripPath='/trips/'+saved.trip.id,model=await req(tripPath+'/model');
  assert.equal(model.days.length,14);
  assert.deepEqual(model.lodgingPlan,draft.model.lodgingPlan);
  const expected=new Map(selection.days.flatMap(day=>day.stops.map(stop=>[JSON.stringify([day.dayId,stop.id]),stop.placeId])));
  const recheck=await req(tripPath+'/route-recheck',{baseRevision:saved.trip.revision});
  assert.equal(recheck.template.days.flatMap(d=>d.stops).length,43);
  for(const day of recheck.template.days)for(const stop of day.stops)assert.equal(stop.savedPlaceId,expected.get(JSON.stringify([day.dayId,stop.id])));
  const proposal=await req(tripPath+'/proposals',{kind:'delay',day:saved.trip.days[0].id,minutes:5});
  assert.deepEqual(proposal.affected,[saved.trip.days[0].id]);
  const editPath=tripPath+'/proposals/'+proposal.id,editTemplate=await req(editPath+'/route-review');
  assert.equal(editTemplate.days.length,1);
  const edit=em.routeSelection(editTemplate);
  for(const [i,stop] of edit.days[0].stops.entries()){
   stop.placeId=editTemplate.days[0].stops[i].savedPlaceId;stop.confirmed=true;
  }
  const checked=await req(editPath+'/route-review',edit);assert.equal(checked.canApprove,true);
  const approved=await req(editPath+'/route-approve',{reviewId:checked.reviewId});
  assert.deepEqual(approved.trip.days.slice(1),saved.trip.days.slice(1));
  assert.deepEqual(approved.trip.lodgingPlan,saved.trip.lodgingPlan);
  assert.equal((await req('/trips')).length,2);
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
