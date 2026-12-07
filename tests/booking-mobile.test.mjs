import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import h from '../mobile/booking-form.cjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
import {assertSchema} from './contract-response-check.mjs';
async function withFixture(bookingChanges,fn){
 const f=createFixtureServer({bookingChanges});f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 const root='http://127.0.0.1:'+f.server.address().port;
 const req=async(path,body,status=200)=>{
  const r=await fetch(root+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const j=await r.json();assert.equal(r.status,status,JSON.stringify(j).slice(0,400));return j;
 };
 try{await fn(req)}finally{await new Promise(r=>f.server.close(r))}
}
const path='/trips/fixture-trip';
test('default device fixture remains read-only for booking changes',async()=>withFixture(false,async req=>{
 assert.equal((await req('/health')).bookingChanges,false);
 assert.equal((await req(path+'/booking-preview',{},403)).error,'FIXTURE_OPERATION_BLOCKED');
 assert.equal((await req(path+'/booking-accept',{},403)).error,'FIXTURE_OPERATION_BLOCKED');
}));
test('opt-in fixture and mobile contract: link visit, second service, conflicting update, accepted update and cancellation',async()=>withFixture(true,async req=>{
 assert.equal((await req('/health')).bookingChanges,true);
 let model=await req(path+'/model');
 const a=model.days[0].items.find(x=>x.activityId==='fixture-a');
 const legacy=model.days[0].items.find(x=>x.activityId==='fixture-b');
 const form={...h.newBooking('d1'),provider:'fixture-travel',reference:'fixture-reference',serviceRef:'fixture-service-a',sourceRef:'fixture-message-1',title:a.title,place:a.place,start:'10:00',duration:'30'};
 assert.deepEqual(h.matchingVisits(model,form).map(x=>x.activityId),['fixture-a']);
 assert.throws(()=>h.bookingRequest(model,form));
 const raw=h.bookingRequest(model,{...form,linkActivityId:'fixture-a'});assertSchema('BookingPreviewRequest',raw);
 const preview=await req(path+'/booking-preview',raw);
 assert.equal(preview.kind,'link');assert.equal(preview.saved,false);assert.equal((await req(path+'/model')).revision,model.revision);
 const save=async(p)=>{const body=h.bookingAcceptance(model,p);assertSchema('ChangeAcceptance',body);const r=await req(path+'/booking-accept',body);assert.equal(r.providerMutation,false);assert.equal(r.routeReviewRequired,true);model=r.model};
 await save(preview);assert.equal(model.revision,2);
 assert.equal(model.days[0].items.find(x=>x.activityId==='fixture-a').protected,true);
 assert.throws(()=>h.bookingAcceptance(model,preview));
 assert.equal((await req(path+'/booking-preview',{...raw,baseRevision:model.revision})).status,'booking_duplicate');
 const second={...h.newBooking('d1'),provider:form.provider,reference:form.reference,serviceRef:'fixture-service-b',serviceType:'train',sourceRef:'fixture-message-2',title:'قطار اصطناعي',place:'fixture-station',start:'13:00',duration:'30'};
 await save(await req(path+'/booking-preview',h.bookingRequest(model,second)));
 let booking=model.bookings.find(b=>b.reference===form.reference),service=booking.services.find(v=>v.serviceRef===second.serviceRef);
 assert.equal(booking.services.length,2);
 const edit={...h.existingBooking(model,booking,service,'update'),start:'12:00',sourceRef:'fixture-message-3'};
 const conflict=await req(path+'/booking-preview',h.bookingRequest(model,edit));assert.equal(conflict.canAccept,false);assert.ok(conflict.issues.some(i=>i.code==='OVERLAP'));assert.throws(()=>h.bookingAcceptance(model,conflict));
 const update=await req(path+'/booking-preview',h.bookingRequest(model,{...edit,start:'14:00'}));
 assert.equal(update.before.activityId,update.after.activityId);await save(update);
 booking=model.bookings.find(b=>b.reference===form.reference);service=booking.services.find(v=>v.serviceRef===second.serviceRef);
 const cancel=h.bookingRequest(model,{...h.existingBooking(model,booking,service,'cancel'),sourceRef:'fixture-message-4'});
 assertSchema('BookingPreviewRequest',cancel);assert.equal(cancel.status,'cancelled');assert.equal(cancel.start,undefined);assert.equal(cancel.dayId,undefined);
 await save(await req(path+'/booking-preview',cancel));
 assert.equal(model.bookingHistory.length,4);assert.equal(model.bookings.find(b=>b.reference===form.reference).services.find(v=>v.serviceRef===second.serviceRef).status,'cancelled_reported');
 assert.deepEqual(model.days[0].items.find(x=>x.activityId==='fixture-b'),legacy);
 assert.ok(!model.days[0].items.some(x=>x.activityId===service.activityId));
 assert.equal((await req(path+'/bookings',{},403)).error,'FIXTURE_OPERATION_BLOCKED');
 assert.equal((await req(path+'/model')).revision,5);
}));
