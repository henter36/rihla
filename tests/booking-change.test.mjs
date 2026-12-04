import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {previewBookingChange} from '../server/booking-change.mjs';
const now=Date.parse('2027-01-01T00:00:00Z');
const trip=()=>({id:'booking-trip',revision:1,routes:[],days:[{id:'d1',date:'2027-01-02',zone:'Europe/Madrid',start:540,end:1200,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[{id:'visit',title:'Museum',place:'Museum',start:600,duration:60},{id:'fixed',title:'Fixed appointment',place:'Fixed venue',start:840,duration:60,fixed:true}]}]});
const raw={baseRevision:1,provider:'Test Travel',reference:'ABC123',serviceRef:'museum-1',serviceType:'activity',status:'confirmed',dayId:'d1',title:'Museum',place:'Museum',start:600,duration:60,sourceRef:'synthetic-message-1'};
test('explicit exact match required for existing visit; legacy reference not guessed',()=>{
 const t=trip();
 assert.throws(()=>previewBookingChange(t,raw,{now}),{code:'BOOKING_LINK_SELECTION_REQUIRED'});
 assert.throws(()=>previewBookingChange(t,{...raw,linkActivityId:'visit',start:610},{now}),{code:'BOOKING_LINK_MISMATCH'});
 const r=previewBookingChange(t,{...raw,linkActivityId:'visit'},{now});
 assert.equal(r.kind,'link');assert.equal(r.canAccept,true);assert.equal(r.after.activityId,'visit');assert.equal(t.days[0].activities[0].fixed,undefined);
 const legacy=trip();legacy.days[0].activities[0].bookingKey=JSON.stringify(['test travel','ABC123']);
 assert.throws(()=>previewBookingChange(legacy,raw,{now}),{code:'BOOKING_LEGACY_RECONCILIATION_REQUIRED'});
});
test('HTTP booking lifecycle preserves service identity and other appointments, blocks conflicts and stale acceptance',async()=>{
 const store=openStore(':memory:');store.create(trip());
 const token='test-booking-change-token',server=createServer({store,token,env:{},planningClock:()=>now,fetcher:async()=>{throw Error('external request forbidden')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port+'/trips/booking-trip';
  const req=async(path,data,status=200)=>{const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const j=await r.json();assert.equal(r.status,status,JSON.stringify(j).slice(0,400));return j};
  const preview=await req('/booking-preview',{...raw,linkActivityId:'visit'});assert.equal(preview.saved,false);assert.equal(store.get('booking-trip').revision,1);
  const accept=(p,baseRevision)=>req('/booking-accept',{previewId:p.previewId,baseRevision,acceptChange:true});
  let saved=await accept(preview,1);assert.equal(saved.trip.revision,2);assert.equal(saved.trip.days[0].activities[0].id,'visit');assert.equal(saved.trip.days[0].activities[0].fixed,true);
  assert.equal((await req('/booking-preview',{...raw,baseRevision:2,linkActivityId:'visit'})).status,'booking_duplicate');
  const second={...raw,baseRevision:2,serviceRef:'train-1',serviceType:'train',title:'Train',place:'Station',start:720,duration:30,sourceRef:'synthetic-message-2'};
  saved=await accept(await req('/booking-preview',second),2);
  assert.equal(saved.model.bookings.length,1);assert.equal(saved.model.bookings[0].services.length,2);assert.equal(saved.trip.revision,3);
  const otherId=saved.trip.days[0].activities.find(a=>a.title==='Train').id;
  const change={...second,baseRevision:3,start:840,sourceRef:'synthetic-message-3'};
  const conflict=await req('/booking-preview',change);assert.equal(conflict.status,'booking_change_conflict');assert.equal(conflict.canAccept,false);assert.equal(conflict.previewId,undefined);assert.ok(conflict.issues.some(i=>i.code==='OVERLAP'));
  assert.equal(store.get('booking-trip').revision,3);
  const update=await req('/booking-preview',{...change,start:765});assert.equal(update.kind,'update');assert.equal(update.before.activityId,otherId);assert.equal(update.after.activityId,otherId);
  const stale=await req('/booking-preview',{...change,start:780,sourceRef:'synthetic-message-4'});
  saved=await accept(update,3);assert.equal(saved.trip.revision,4);assert.equal(saved.trip.days[0].activities.find(a=>a.id===otherId).start,765);assert.equal(saved.routeReviewRequired,true);
  assert.equal((await req('/booking-accept',{previewId:stale.previewId,baseRevision:3,acceptChange:true},409)).error,'BOOKING_PREVIEW_STALE');
  assert.equal((await req('/booking-preview',{...second,baseRevision:4},409)).error,'BOOKING_OLD_OBSERVATION');
  const cancellation={baseRevision:4,provider:raw.provider,reference:raw.reference,serviceRef:'train-1',serviceType:'train',status:'cancelled',sourceRef:'synthetic-cancellation'};
  const cancel=await req('/booking-preview',cancellation);assert.equal(cancel.kind,'cancel');assert.ok(store.get('booking-trip').days[0].activities.some(a=>a.id===otherId));
  saved=await accept(cancel,4);assert.equal(saved.trip.revision,5);assert.equal(saved.providerMutation,false);assert.ok(!saved.trip.days[0].activities.some(a=>a.id===otherId));assert.deepEqual(saved.trip.days[0].activities.find(a=>a.id==='fixed'),trip().days[0].activities[1]);
  const model=await req('/model');assert.equal(model.bookings.length,1);assert.equal(model.bookings[0].services.length,2);assert.equal(model.bookings[0].services.find(s=>s.serviceRef==='train-1').status,'cancelled_reported');assert.equal(model.bookingHistory.length,4);
  assert.equal((await req('/booking-preview',{...cancellation,baseRevision:5})).status,'booking_duplicate');
  assert.deepEqual(saved.trip.routes,[]);
 }finally{await new Promise(r=>server.close(r));store.close()}
});
