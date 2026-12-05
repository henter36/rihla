import test from 'node:test';
import assert from 'node:assert/strict';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createRouteReviews} from '../server/route-review.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
const initial={id:'trip',revision:1,days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'a1',title:'Visit',place:'Museum',start:660,duration:30}]}],routes:[]};
const routeOk={status:'provider_response',source:'Google Maps',durationMinutes:10};
const error=code=>Object.assign(Error(code),{code});
function proposal(current){
 const next=structuredClone(current);next.days[0].activities[0].start+=10;
 return {baseRevision:current.revision,next,affected:['d1'],issues:[]};
}
function choose(t){
 return {tripId:t.tripId,baseRevision:t.baseRevision,fingerprint:t.fingerprint,days:t.days.map(d=>({...d,stops:d.stops.map(s=>({id:s.id,label:s.label,placeId:s.savedPlaceId??({'$start':'base-start','$end':'base-end'}[s.id]??'museum-id'),confirmed:true}))}))};
}
async function setup(t){
 const db=openOwnedStore(':memory:',{ownerId:'owner_A',clock:()=>now});
 t.after(()=>db.close());
 db.create(initial);
 const options={clock:()=>now,listConfirmedPlaces:db.listConfirmedPlaces,forgetObsoleteConfirmedPlace:db.forgetObsoleteConfirmedPlace};
 const review=createRouteReviews({...options,route:async()=>routeOk});
 const p=proposal(initial),result=await review.review(initial,'p1',p,choose(review.template(initial,p)),{env:{}});
 review.approve(initial,'p1',p,result.reviewId,db.saveRouteReviewed);
 return {db,options,current:db.get(initial.id)};
}
test('independent not-found diagnostic invalidates only the implicated saved station',async t=>{
 const {db,options,current}=await setup(t),p=proposal(current),calls=[];
 const review=createRouteReviews({...options,route:async()=>{throw error('PROVIDER_ERROR')},diagnostic:async id=>{calls.push(id);return {status:id==='museum-id'?'not_found':'valid'}}});
 const result=await review.review(current,'p2',p,choose(review.template(current,p)),{env:{}});
 assert.equal(result.canApprove,false);
 assert.equal(result.requests,3);
 assert.equal(result.issues[0].code,'ROUTE_SAVED_PLACE_OBSOLETE');
 assert.equal(result.issues[0].stopId,review.template(current,p).days[0].stops[1].id);
 assertCurrentResponse('proposalRouteReview',422,result);
 assert.deepEqual(calls,['base-start','museum-id']);
 assert.equal(db.get(current.id).revision,current.revision);
 const again=review.template(current,p).days[0].stops;
 assert.equal(again[0].savedPlaceId,'base-start');
 assert.equal(again[1].savedPlaceId,undefined);
 assert.equal(again[2].savedPlaceId,'base-end');
});
test('generic diagnostic failure never deletes saved places; newly chosen IDs are not probed',async t=>{
 const {db,options,current}=await setup(t),p=proposal(current),calls=[];
 const review=createRouteReviews({...options,route:async()=>{throw error('PROVIDER_ERROR')},diagnostic:async id=>{calls.push(id);throw error('PROVIDER_ERROR')}});
 const s=choose(review.template(current,p));s.days[0].stops[1].placeId='new-choice';
 const result=await review.review(current,'p2',p,s,{env:{}});
 assert.equal(result.issues[0].code,'PROVIDER_ERROR');
 assert.deepEqual(calls,['base-start']);
 assert.equal(db.listConfirmedPlaces(current.id).length,3);
});
test('an approval from a separate review instance cannot resurrect a removed saved ID',async t=>{
 const {db,options,current}=await setup(t),p=proposal(current);
 const review=createRouteReviews({...options,route:async()=>routeOk});
 const result=await review.review(current,'p2',p,choose(review.template(current,p)),{env:{}});
 const obsolete=db.listConfirmedPlaces(current.id).find(row=>row.placeId==='museum-id');
 assert.equal(db.forgetObsoleteConfirmedPlace(current.id,current.revision,obsolete),true);
 assert.throws(()=>review.approve(current,'p2',p,result.reviewId,db.saveRouteReviewed),{code:'ROUTE_PROPOSAL_STALE'});
 assert.equal(db.get(current.id).revision,current.revision);
 assert.equal(db.listConfirmedPlaces(current.id).length,2);
});
