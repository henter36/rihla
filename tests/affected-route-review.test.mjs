import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteReviews,routeReviewTemplate} from '../server/route-review.mjs';
import {openStore} from '../server/store.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {projectTrip} from '../server/trip-model.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-02T07:00:00Z');
const day=n=>({id:'d'+n,date:'2027-01-0'+(n+1),zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'a'+n,title:'Visit '+n,place:'Place'+n,start:660,duration:30}]});
const trip=()=>({id:'scope-trip',revision:1,days:[day(1),day(2),day(3)],routes:[]});
function proposal(current,affected,change){
 const next=structuredClone(current);
 change?.(next);
 return {baseRevision:current.revision,next,issues:[],affected};
}
function selection(current,p){
 const template=routeReviewTemplate(current,p);
 delete template.canApprove;
 for(const day of template.days){
  for(const stop of day.stops){stop.placeId=stop.label;stop.confirmed=true}
 }
 return template;
}
const walk={status:'provider_response',source:'Google Maps',durationMinutes:10};
const transitions=(model,id)=>model.days.find(d=>d.id===id).items.filter(x=>x.kind==='transition');
function choices(current){
 const model=projectTrip(current);
 return model.days.flatMap(d=>transitions(model,d.id).map(x=>({dayId:d.id,transitionId:x.id,mode:'transit'})));
}
test('day two review preserves saved modes in both stores and never routes the other days',async()=>{
 for(const open of [()=>openStore(':memory:'),()=>openOwnedStore(':memory:',{ownerId:'owner_A'})]){
  const db=open();
  try{
   const initial=trip();
   db.create(initial);
   assert.equal(db.saveRouteReviewed({...initial,revision:2},1,choices(initial)),true);
   const current=db.get(initial.id),p=proposal(current,['d2'],next=>{next.days[1].activities=[]});
   const s=selection(current,p),calls=[];
   assert.deepEqual(s.days.map(d=>d.dayId),['d2']);
   const service=createRouteReviews({clock:()=>now,route:async input=>{calls.push(input);return walk}});
   const result=await service.review(current,'p',p,s,{env:{}});
   assert.equal(result.canApprove,true);
   assert.ok(result.legs.every(l=>l.dayId==='d2'));
   assert.equal(calls.length,0);
   const saved=service.approve(current,'p',p,result.reviewId,db.saveRouteReviewed);
   assert.equal(saved.trip.revision,3);
   const model=db.getModel(current.id);
   for(const id of ['d1','d3']){assert.ok(transitions(model,id).every(x=>x.mode==='transit'&&x.modeUserSelected))}
   assert.ok(transitions(model,'d2').every(x=>x.mode==='walk'&&x.modeUserSelected));
   assert.throws(()=>service.approve(db.get(current.id),'p',p,result.reviewId,db.saveRouteReviewed),{code:'ROUTE_REVIEW_REQUIRED'});
  }finally{db.close()}
 }
});
test('nonadjacent affected days do not require matching overnight place IDs across skipped days',async()=>{
 const current=trip(),p=proposal(current,['d3','d1'],next=>{
  next.days[0].activities[0].start=670;
  next.days[2].activities[0].start=670;
 });
 const s=selection(current,p);
 assert.deepEqual(s.days.map(d=>d.dayId),['d1','d3']);
 s.days[1].stops[0].placeId='IndependentBaseIdentity';
 const service=createRouteReviews({clock:()=>now,route:async()=>walk});
 assert.equal((await service.review(current,'p',p,s,{env:{}})).canApprove,true);
 const wrong=structuredClone(s);wrong.days[1].dayId='d2';
 await assert.rejects(service.review(current,'p',p,wrong,{env:{}}),{code:'ROUTE_SELECTION_MISMATCH'});
 const missing=structuredClone(s);missing.days.pop();
 await assert.rejects(service.review(current,'p',p,missing,{env:{}}),{code:'ROUTE_SELECTION_MISMATCH'});
 const omitted=proposal(current,['d1'],next=>{next.days[2].activities[0].start=680});
 assert.throws(()=>routeReviewTemplate(current,omitted),{code:'ROUTE_DAY_CHANGED'});
});
test('adjacent affected days must agree on the overnight identity; saved continuity still checked',async()=>{
 const current=trip(),p=proposal(current,['d1','d2']),s=selection(current,p);
 s.days[1].stops[0].placeId='Different';
 const service=createRouteReviews({clock:()=>now,route:async()=>{throw Error('unexpected provider call')}});
 await assert.rejects(service.review(current,'p',p,s,{env:{}}),{code:'ROUTE_OVERNIGHT_BASE_MISMATCH'});
 const inconsistent=proposal(current,['d2'],next=>{next.days[1].startPlace='Wrong'});
 assert.throws(()=>routeReviewTemplate(current,inconsistent),{code:'ROUTE_PROPOSAL_CONSTRAINTS'});
});
test('past completed day does not prevent review of a future unaffected-boundary edit',async()=>{
 const current=trip();
 current.days[0].activities[0].completed=true;
 const clock=Date.parse('2027-01-02T16:00:00Z');
 const p=proposal(current,['d3'],next=>{next.days[2].activities[0].start=670});
 const service=createRouteReviews({clock:()=>clock,route:async()=>walk});
 assert.equal((await service.review(current,'p',p,selection(current,p),{env:{}})).canApprove,true);
 const active=proposal(current,['d1']);
 assert.throws(()=>routeReviewTemplate(current,active),{code:'ACTIVE_DAY_REPLAN_REQUIRED'});
});

test('an untouched neighboring overnight ID constrains review without adding days or requests',async t=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});t.after(()=>store.close());
 const initial=trip();store.create(initial);
 const rows=[{dayId:'d1',stopId:'$end',label:'Base',placeId:'Base'},{dayId:'d3',stopId:'$start',label:'Base',placeId:'Base'}];
 assert.equal(store.saveRouteReviewed({...initial,revision:2},1,choices(initial),'seed',['d1','d3'],rows),true);
 const current=store.get(initial.id),p=proposal(current,['d2'],next=>{next.days[1].activities=[]});
 const calls=[],service=createRouteReviews({clock:()=>now,listConfirmedPlaces:store.listConfirmedPlaces,route:async input=>{calls.push(input);return walk}});
 const s=selection(current,p);
 assert.deepEqual(s.days.map(d=>d.dayId),['d2']);
 for(const stopId of ['$start','$end']){
  const wrong=structuredClone(s);wrong.days[0].stops.find(x=>x.id===stopId).placeId='DifferentHotel';
  await assert.rejects(service.review(current,'p',p,wrong,{env:{}}),{code:'ROUTE_OVERNIGHT_BASE_MISMATCH'});
 }
 const point=structuredClone(s);const stop=point.days[0].stops[0];delete stop.placeId;stop.point={latitude:41,longitude:2};
 await assert.rejects(service.review(current,'p',p,point,{env:{}}),{code:'ROUTE_OVERNIGHT_BASE_MISMATCH'});
 assert.equal(calls.length,0);
 const reviewed=await service.review(current,'p',p,s,{env:{}});
 assert.equal(reviewed.canApprove,true);assert.equal(reviewed.requests,0);
 const saved=store.listConfirmedPlaces(current.id).find(x=>x.dayId==='d1');
 assert.equal(store.forgetObsoleteConfirmedPlace(current.id,current.revision,saved),true);
 assert.throws(()=>service.approve(current,'p',p,reviewed.reviewId,store.saveRouteReviewed),{code:'ROUTE_PROPOSAL_STALE'});
 assert.equal(store.get(current.id).revision,2);
 const next=await service.review(current,'p',p,s,{env:{}});
 service.approve(current,'p',p,next.reviewId,store.saveRouteReviewed);
 assert.equal(store.get(current.id).revision,3);
 assert.ok(store.listConfirmedPlaces(current.id).some(x=>x.dayId==='d3'&&x.placeId==='Base'));
 assert.equal(calls.length,0);
});

test('template supplies required overnight IDs only from matching untouched neighbors',t=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});t.after(()=>store.close());
 const initial=trip();store.create(initial);
 const rows=[{dayId:'d1',stopId:'$end',label:'Base',placeId:'RequiredHotel'},{dayId:'d2',stopId:'$start',label:'Base',placeId:'OldHotel'}];
 assert.equal(store.saveRouteReviewed({...initial,revision:2},1,choices(initial),'seed',['d1','d2'],rows),true);
 const current=store.get(initial.id),saved=store.listConfirmedPlaces(current.id);
 const view=routeReviewTemplate(current,proposal(current,['d2']),saved);
 assertSchema('RouteReviewTemplate',view);
 assert.equal(view.days.length,1);
 const start=view.days[0].stops[0];
 assert.equal(start.savedPlaceId,'OldHotel');
 assert.equal(start.requiredPlaceId,'RequiredHotel');
 assert.equal(start.requiredSavedAt,new Date(now).toISOString());
 assert.equal(start.confirmed,false);assert.equal(start.placeId,'');
 assert.equal(view.days[0].stops.at(-1).requiredPlaceId,undefined);
 const adjacent=routeReviewTemplate(current,proposal(current,['d1','d2']),saved);
 assert.equal(adjacent.days[1].stops[0].requiredPlaceId,undefined);
 assert.equal(routeReviewTemplate(current,proposal(current,['d2']),[]).days[0].stops[0].requiredPlaceId,undefined);
});
test('obsolete locked overnight hint is removed only after explicit not-found diagnosis',async t=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});t.after(()=>store.close());
 const initial=trip();store.create(initial);
 const rows=[{dayId:'d1',stopId:'$end',label:'Base',placeId:'ObsoleteHotel'}];
 assert.equal(store.saveRouteReviewed({...initial,revision:2},1,choices(initial),'seed',['d1'],rows),true);
 const current=store.get(initial.id),p=proposal(current,['d2']),s=selection(current,p),diagnosed=[];
 s.days[0].stops[0].placeId='ObsoleteHotel';
 const service=createRouteReviews({clock:()=>now,listConfirmedPlaces:store.listConfirmedPlaces,forgetObsoleteConfirmedPlace:store.forgetObsoleteConfirmedPlace,route:async()=>{throw Object.assign(Error('no route'),{code:'NO_ROUTE'})},diagnostic:async id=>{diagnosed.push(id);return {status:'not_found'}}});
 assert.equal(service.template(current,p).days[0].stops[0].requiredPlaceId,'ObsoleteHotel');
 const result=await service.review(current,'p',p,s,{env:{}});
 assert.equal(result.canApprove,false);
 assert.deepEqual(diagnosed,['ObsoleteHotel']);
 assert.deepEqual(result.issues.map(x=>[x.dayId,x.stopId,x.code]),[['d2','$start','ROUTE_SAVED_PLACE_OBSOLETE']]);
 assert.equal(service.template(current,p).days[0].stops[0].requiredPlaceId,undefined);
 assert.deepEqual(store.listConfirmedPlaces(current.id),[]);
 assert.equal(store.get(current.id).revision,2);
});
