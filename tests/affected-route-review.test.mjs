import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteReviews,routeReviewTemplate} from '../server/route-review.mjs';
import {openStore} from '../server/store.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {projectTrip} from '../server/trip-model.mjs';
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
