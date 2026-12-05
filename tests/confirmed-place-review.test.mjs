import test from 'node:test';
import assert from 'node:assert/strict';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createRouteReviews} from '../server/route-review.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const initial={id:'trip',revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'a1',title:'Visit',place:'Museum',start:660,duration:30}]}],routes:[]};
function proposal(current){
 const next=structuredClone(current);
 next.days[0].activities[0].start+=10;
 return {baseRevision:current.revision,next,affected:['d1'],issues:[]};
}
function choose(template){
 return {tripId:template.tripId,baseRevision:template.baseRevision,fingerprint:template.fingerprint,days:template.days.map(d=>({...d,stops:d.stops.map(s=>({id:s.id,label:s.label,placeId:s.savedPlaceId??(s.id==='$start'?'base-start':s.id==='$end'?'base-end':'museum-id'),confirmed:true}))}))};
}
test('approved explicit station IDs return in next review; preview alone never persists',async()=>{
 const db=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 try{
  db.create(initial);
  const review=createRouteReviews({clock:()=>now,listConfirmedPlaces:db.listConfirmedPlaces,route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:10})});
  const p=proposal(initial),t=review.template(initial,p);
  assertCurrentResponse('tripProposalRouteTemplate',200,t);
  const result=await review.review(initial,'p1',p,choose(t),{env:{}});
  assert.equal(result.canApprove,true);
  assert.deepEqual(db.listConfirmedPlaces(initial.id),[]);
  review.approve(initial,'p1',p,result.reviewId,db.saveRouteReviewed);
  const current=db.get(initial.id),next=proposal(current),again=review.template(current,next);
  assert.equal(again.days[0].stops[0].savedPlaceId,'base-start');
  assert.equal(again.days[0].stops[1].savedPlaceId,'museum-id');
  assert.equal(again.days[0].stops[2].savedPlaceId,'base-end');
  assert.ok(again.days[0].stops.every(s=>s.confirmed===false&&s.placeId===''&&s.savedAt===new Date(now).toISOString()));
  assert.equal(db.exportTravelSnapshot().confirmedPlaces.length,3);
  next.next.days[0].activities[0].place='Another museum';
  assert.equal(review.template(current,next).days[0].stops[1].savedPlaceId,undefined);
 }finally{db.close()}
});
