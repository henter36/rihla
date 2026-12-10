import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {ingestBookingMail} from '../server/booking-inbox.mjs';
import {confirmedPlacesAccess} from '../server/confirmed-places.mjs';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
const rp=createRequire(import.meta.url)('../mobile/ui/return-plan-model.cjs');
const now=Date.parse('2027-01-01T08:00:00Z');
const trip={id:'trip-return',revision:1,destination:'Madrid',routes:[],days:[{id:'d1',date:'2027-01-15',zone:'Europe/Madrid',start:540,end:1140,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]}]};
const path='/trips/trip-return/return-plan-preview';
const input={baseRevision:1,returnKind:'ground',mode:'taxi',origin:{kind:'selected_place',placeId:'fixture-origin'},destination:{kind:'selected_place',placeId:'fixture-home'}};
async function setup(t,enabled){
 const f=createOwnedSessionFixture({privacyClock:()=>now,returnPlanPreview:enabled});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 t.after(()=>new Promise(resolve=>f.server.close(resolve)));
 const [a,b]=f.accounts,base='http://127.0.0.1:'+f.server.address().port;
 const call=(owner,url=path,body=input,method='POST')=>fetch(base+url,{method,headers:{...(owner?{Authorization:'Bearer '+owner.token}:{}),...(body!==null?{'Content-Type':'application/json'}:{})},...(body!==null?{body:JSON.stringify(body)}:{})});
 f.inspectOwner(a.id,store=>store.create(structuredClone(trip)));
 return {f,a,b,call};
}
test('return preview remains disabled by default',async t=>{
 const {a,call}=await setup(t,undefined);
 assert.equal((await call(a)).status,404);
});
test('owner fixture returns the proposed preview without changing trip or exposing it to another owner',async t=>{
 const {f,a,b,call}=await setup(t,true);
 const before=f.inspectOwner(a.id,store=>store.exportTravelSnapshot());
 const response=await call(a);
 assert.equal(response.status,200);
 assert.equal(response.headers.get('cache-control'),'no-store');
 const result=await response.json();
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');
 assert.equal(result.flight,null);
 assert.equal(result.saved,false);
 assert.equal(result.providerMutation,false);
 assert.equal(result.bookingExecuted,false);
 assert.equal(result.options[0].source,'Synthetic fixture');
 assert.deepEqual(f.inspectOwner(a.id,store=>store.exportTravelSnapshot()),before);
 assert.equal((await call(b)).status,404);
 assert.equal((await call(null)).status,401);
 assert.equal((await call(a,path,{...input,baseRevision:2})).status,409);
 assert.equal((await call(a,path,{...input,ownerId:b.id})).status,400);
 assert.equal((await call(a,path+'?ownerId='+b.id)).status,400);
 assert.equal((await call(a,path,{...input,origin:{kind:'current_location',locationConsent:false,latitude:24,longitude:46}})).status,400);
 assert.equal((await call(a,path,{...input,destination:{kind:'selected_place',placeId:'unverified'}})).status,200);
 const unresolved=await (await call(a,path,{...input,destination:{kind:'selected_place',placeId:'unverified'}})).json();
 assert.equal(unresolved.status,'needs_destination');
 await call(a,'/session/logout',null);
 assert.equal((await call(a)).status,401);
});

const domain='mail.rihla.invalid',key=Buffer.alloc(32,7);
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'SYNTHETIC-RETURN',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',address:{addressLocality:'Madrid'}},arrivalAirport:{iataCode:'CDG',address:{addressLocality:'Paris'}},departureTime:'2027-01-15T23:00:00+01:00',arrivalTime:'2027-01-15T23:55:00+01:00'}};
function receiveFlight(store,db,deliveryId,markup,scope){
 const recipient=store.issueBookingMailAlias(scope,domain).address;
 ingestBookingMail(db,{recipient,deliveryId,channel:'forward',issuerKey:'synthetic-airline',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key,clock:()=>now,includeFlightSegments:true});
}
function seedReturnFlight(f,owner){
 return f.inspectOwner(owner.id,(store,path)=>{
  const db=new DatabaseSync(path);
  try{
   const places=confirmedPlacesAccess(db,owner.id,{clock:()=>now});
   db.exec('BEGIN IMMEDIATE');
   places.replaceApproved(store.get(trip.id),['d1'],[{dayId:'d1',stopId:'$end',label:'Base',placeId:'fixture-last-hotel'}]);
   db.exec('COMMIT');
   receiveFlight(store,db,'flight',flight,trip.id);
   const item=store.listBookingInboxItems().find(i=>i.status==='pending_link');
   assert.ok(item);
   store.confirmBookingReview({id:item.id,tripId:trip.id,baseRevision:1,reviewToken:store.readBookingReview(item.id).reviewToken,confirm:true});
   return item.id;
  }finally{db.close()}
 });
}
test('HTTP prepares the linked return ticket and routes from last hotel after one explicit confirmation',async t=>{
 const {f,a,b,call}=await setup(t,true);
 const bookingItemId=seedReturnFlight(f,a),before=f.inspectOwner(a.id,store=>store.exportTravelSnapshot());
 const request={baseRevision:1,bookingItemId,mode:'taxi'};
 const response=await call(a,path,request);
 assert.equal(response.status,200);
 const pending=await response.json();
 assertSchema('ReturnPlanPreview',pending);
 assert.equal(pending.status,'needs_departure_details');
 assert.equal(pending.departureReview.reviewRequired,true);
 assert.equal(pending.departureReview.manualDeparture.airport,'MAD');
 assert.equal(pending.departureReview.departureLocalMinute,1380);
 assert.equal(pending.options.length,0);
 const review=rp.departureReview(pending);
 assert.match(review.text,/MAD · 15 يناير الساعة 23:00/);
 const accepted=rp.request({revision:1},rp.useTicket({mode:'taxi'},review));
 assertSchema('ReturnPlanPreviewRequest',accepted);
 const answer=await call(a,path,accepted);
 assert.equal(answer.status,200);
 const ready=await answer.json();
 assertSchema('ReturnPlanPreview',ready);
 assert.equal(ready.status,'ready_estimate');
 assert.equal(ready.origin.placeId,'fixture-last-hotel');
 assert.equal(ready.destination.placeId,'fixture-airport-mad');
 assert.equal(ready.flight.evidence,'traveler_reported');
 assert.equal(ready.leaveAt,'2027-01-15T18:30:00.000Z');
 assert.equal(ready.recommendedAirportArrivalAt,'2027-01-15T19:00:00.000Z');
 const view=rp.view(ready,'2027-01-15');
 assert.match(view.text,/19:30.*20:00/);
 assert.equal(view.flight.reported,true);
 assert.match(view.disclaimer,/ليس تأكيدًا/);
 const ground=rp.request({revision:1},{...rp.groundChoice(accepted),destination:{kind:'selected_place',placeId:'fixture-next-city'}});
 assertSchema('ReturnPlanPreviewRequest',ground);
 assert.equal(Object.hasOwn(ground,'manualDeparture'),false);
 assert.equal(Object.hasOwn(ground,'bookingItemId'),false);
 const groundResponse=await call(a,path,ground);
 assert.equal(groundResponse.status,200);
 const byRoad=await groundResponse.json();
 assertSchema('ReturnPlanPreview',byRoad);
 assert.equal(byRoad.status,'ready_estimate');
 assert.equal(byRoad.flight,null);
 assert.equal(byRoad.origin.placeId,'fixture-last-hotel');
 assert.equal(byRoad.destination.placeId,'fixture-next-city');
 assert.deepEqual(f.inspectOwner(a.id,store=>store.exportTravelSnapshot()),before);
 assert.equal((await call(b,path,accepted)).status,404);
 f.inspectOwner(a.id,(store,path)=>{
  const db=new DatabaseSync(path);
  try{receiveFlight(store,db,'cancel',{...flight,reservationStatus:'ReservationCancelled'},null)}finally{db.close()}
 });
 const cancelled=await (await call(a,path,accepted)).json();
 assertSchema('ReturnPlanPreview',cancelled);
 assert.equal(cancelled.status,'needs_departure_details');
 assert.equal(cancelled.departureReview,null);
 assert.deepEqual(cancelled.options,[]);
});

test('HTTP conflict recovery keeps the protected appointment and selects a compatible route',async t=>{
 const {f,a,call}=await setup(t,true);
 const conflictTrip={...structuredClone(trip),id:'trip-conflict'};
 conflictTrip.days[0].end=1200;
 conflictTrip.days[0].activities=[{id:'protected-visit',title:'موعد محجوز للاختبار',place:'Fixture venue',start:1140,duration:25,fixed:true,bookingKey:'["fixture","synthetic-booking"]',bookingEvidence:'user'}];
 f.inspectOwner(a.id,store=>store.create(conflictTrip));
 const before=f.inspectOwner(a.id,store=>store.exportTravelSnapshot());
 const url='/trips/trip-conflict/return-plan-preview';
 const choice={origin:{kind:'selected_place',placeId:'fixture-origin'},manualDeparture:{airport:'MAD',departureAt:'2027-01-15T22:00:00Z',zone:'Europe/Madrid'}};
 const preview=async mode=>{
  const request=rp.request(conflictTrip,{...choice,...(mode?{mode}:{})});
  assertSchema('ReturnPlanPreviewRequest',request);
  const response=await call(a,url,request);
  assert.equal(response.status,200);
  const result=await response.json();assertSchema('ReturnPlanPreview',result);return result;
 };
 const transit=await preview('transit');
 assert.equal(transit.status,'schedule_conflict');
 assert.deepEqual(transit.conflicts.map(c=>[c.activityId,c.protected]),[['protected-visit',true]]);
 assert.equal(transit.options[0].leaveAt,'2027-01-15T18:15:00.000Z');
 assert.match(rp.view(transit,'2027-01-15').conflicts[0].text,/محمي/);
 const taxi=await preview('taxi');
 assert.equal(taxi.status,'ready_estimate');
 assert.equal(taxi.leaveAt,'2027-01-15T18:30:00.000Z');
 assert.deepEqual(taxi.conflicts,[]);
 const automatic=await preview();
 assert.equal(automatic.status,'ready_estimate');
 assert.ok(automatic.options.some(x=>x.mode==='taxi'));
 assert.ok(automatic.options.every(x=>x.mode!=='transit'));
 assert.deepEqual(f.inspectOwner(a.id,store=>store.exportTravelSnapshot()),before);
});
