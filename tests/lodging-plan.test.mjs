import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {validateCoreTrip} from '../server/trip-model.mjs';
import {previewLodgingPlan} from '../server/lodging-plan.mjs';
import h from '../mobile/lodging-form.cjs';
import p from '../mobile/trip-presentation.cjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),dates=['2027-01-02','2027-01-03','2027-01-04','2027-01-05'];
const trip=()=>({id:'lodging-trip',revision:1,routes:[],days:dates.map((date,i)=>({id:'d'+(i+1),date,zone:'Europe/Madrid',start:480,end:1140,startPlace:i===0?'Airport':'Old-base',endPlace:i===3?'Airport':'Old-base',mode:'walk',activities:[{id:'visit-'+i,title:'Visit '+i,place:'Visit-'+i,start:720,duration:30,...(i===1?{fixed:true,bookingKey:'["test","original"]',bookingEvidence:'user'}:{})}]}))});
const stays=[{id:'stay-1',name:'Hotel A',place:'Hotel-A',checkInDate:dates[0],checkOutDate:dates[2],checkInMinute:900,checkOutMinute:540},{id:'stay-2',name:'Hotel B',place:'Hotel-B',checkInDate:dates[2],checkOutDate:dates[3],checkInMinute:960,checkOutMinute:540}];
const raw={baseRevision:1,stays};
test('three nights in two hotels link day endpoints without occupying the whole day',()=>{
 const t=trip(),before=structuredClone(t),r=previewLodgingPlan(t,raw,{now});
 assert.equal(r.canAccept,true);assert.deepEqual(t,before);assert.deepEqual(r.stays.map(s=>s.nights),[2,1]);
 const n=r.proposal.next;
 assert.deepEqual(n.days.map(d=>[d.startPlace,d.endPlace]),[['Airport','Hotel-A'],['Hotel-A','Hotel-A'],['Hotel-A','Hotel-B'],['Hotel-B','Hotel-B']]);
 assert.deepEqual(n.days.flatMap(d=>d.activities.filter(a=>!a.id.startsWith('lodging-slot:'))),before.days.flatMap(d=>d.activities));
 assert.equal(n.days[1].activities.length,1);
 assert.deepEqual(n.days[2].activities.map(a=>[a.id,a.start]),[['lodging-slot:stay-1:check-out',540],['visit-2',720],['lodging-slot:stay-2:check-in',960]]);
 assert.ok(n.days.flatMap(d=>d.activities.filter(a=>a.id.startsWith('lodging-slot:'))).every(a=>a.fixed&&a.duration===15&&!a.bookingKey));
 const changed=structuredClone(n);changed.days[1].startPlace='Different';
 assert.throws(()=>validateCoreTrip(changed),{code:'LODGING_BASE_MISMATCH'});
 const lost=structuredClone(n);lost.days[0].activities=lost.days[0].activities.filter(a=>!a.id.startsWith('lodging-slot:'));
 assert.throws(()=>validateCoreTrip(lost),{code:'LODGING_SLOT_MISMATCH'});
});
test('reject gaps, overlapping nights, changed time zones, elapsed trip and conflicting slots',()=>{
 const t=trip();
 for(const bad of [[{...stays[0],checkOutDate:dates[1]},stays[1]],[stays[0],{...stays[1],checkInDate:dates[1]}],[stays[0]]])assert.throws(()=>previewLodgingPlan(t,{...raw,stays:bad},{now}),{code:'LODGING_NIGHTS_INVALID'});
 assert.throws(()=>previewLodgingPlan(t,{...raw,stays:[{...stays[0],checkOutMinute:1000},stays[1]]},{now}),{code:'LODGING_CHECKOUT_AFTER_CHECKIN'});
 const zones=trip();zones.days[2].zone='Europe/London';
 assert.throws(()=>previewLodgingPlan(zones,raw,{now}),{code:'LODGING_ZONE_CHANGE_UNSUPPORTED'});
 assert.throws(()=>previewLodgingPlan(t,raw,{now:Date.parse('2027-01-03T00:00:00Z')}),{code:'LODGING_FUTURE_TRIP_REQUIRED'});
 const conflict=previewLodgingPlan(t,{...raw,stays:[{...stays[0],checkInMinute:720},stays[1]]},{now});
 assert.equal(conflict.canAccept,false);assert.ok(conflict.issues.some(i=>i.code==='OVERLAP'));
});
test('HTTP lodging form preview, explicit acceptance, update and independent route recheck',async()=>{
 const store=openStore(':memory:');store.create(trip());let calls=0;
 const token='test-lodging-token-1234',server=createServer({store,token,env:{},planningClock:()=>now,routeReviewRoute:async()=>{calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:5}},fetcher:async()=>{throw Error('unexpected network')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+server.address().port+'/trips/lodging-trip';
  const req=async(path,data,status=200)=>{const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const j=await r.json();assert.equal(r.status,status,JSON.stringify(j).slice(0,400));return j};
  let model=await req('/model'),form=h.lodgingForm(model);
  form=h.splitStay(model,form,0,dates[2]);assert.equal(form.length,2);
  const merged=h.mergeStay(form,0);assert.equal(merged.length,1);assert.equal(merged[0].checkOutDate,dates[3]);
  form=form.map((x,i)=>({...x,name:stays[i].name,place:stays[i].place,checkInTime:i?'16:00':'15:00',checkOutTime:'09:00'}));
  const input=h.lodgingRequest(model,form);assertSchema('LodgingPreviewRequest',input);
  const preview=await req('/lodging-preview',input);assert.equal(preview.status,'lodging_plan_preview');assert.equal(preview.saved,false);assert.equal(store.get('lodging-trip').revision,1);assert.equal(calls,0);
  const acceptance=h.lodgingAcceptance(model,preview);assertSchema('ChangeAcceptance',acceptance);
  assert.equal((await req('/booking-accept',acceptance,409)).error,'BOOKING_PREVIEW_STALE');
  let saved=await req('/lodging-accept',acceptance);model=saved.model;
  assert.equal(model.revision,2);assert.equal(model.lodgingPlan.stays.length,2);assert.equal(saved.routeReviewRequired,true);assert.equal(saved.providerMutation,false);
  assert.throws(()=>h.lodgingAcceptance(model,preview));
  assert.equal((await req('/lodging-accept',acceptance,409)).error,'LODGING_PREVIEW_STALE');
  assert.equal((await req('/lodging-preview',h.lodgingRequest(model,h.lodgingForm(model)))).status,'lodging_unchanged');
  form=h.lodgingForm(model);form[1].name='Hotel B changed';form[1].place='Hotel-B-new';
  const update=await req('/lodging-preview',h.lodgingRequest(model,form));saved=await req('/lodging-accept',h.lodgingAcceptance(model,update));model=saved.model;
  assert.equal(model.revision,3);assert.equal(model.days[2].endPlace,'Hotel-B-new');assert.equal(model.days[3].startPlace,'Hotel-B-new');assert.equal(model.days[3].endPlace,'Hotel-B-new');
  assert.equal(saved.trip.days[2].activities.filter(a=>a.id==='lodging-slot:stay-2:check-in').length,1);
  assert.deepEqual(saved.trip.days[1].activities[0],trip().days[1].activities[0]);
  const q=await req('/route-recheck',{baseRevision:3},201);assert.equal(calls,0);
  const selection=p.routeSelection(q.template);for(const d of selection.days)for(const s of d.stops){s.placeId=s.label;s.confirmed=true}
  assert.equal(p.selectionReady(selection),true);
  const review=await req('/proposals/'+q.id+'/route-review',selection);assert.equal(review.canApprove,true);assert.ok(calls>0);
  const approved=await req('/proposals/'+q.id+'/route-approve',{reviewId:review.reviewId});
  assert.equal(approved.trip.revision,4);assert.deepEqual(approved.trip.days,saved.trip.days);assert.deepEqual(approved.trip.lodgingPlan,saved.trip.lodgingPlan);assert.deepEqual(approved.trip.routes,[]);
  assert.equal((await req('/model')).revision,4);
 }finally{await new Promise(r=>server.close(r));store.close()}
});

test('a legacy lodging plan with the old departure endpoint is corrected by preview without changing the original booking',()=>{
 const original=trip(),initial=previewLodgingPlan(original,raw,{now}).proposal.next;
 initial.days.at(-1).endPlace='Old-base';
 assert.doesNotThrow(()=>validateCoreTrip(initial));
 const corrected=previewLodgingPlan(initial,raw,{now});
 assert.equal(corrected.status,'lodging_plan_preview');
 assert.equal(corrected.proposal.next.days.at(-1).endPlace,'Hotel-B');
 assert.equal(initial.days.at(-1).endPlace,'Old-base');
 assert.deepEqual(corrected.affectedDays,['d4']);
 assert.deepEqual(corrected.proposal.next.days.flatMap(d=>d.activities),initial.days.flatMap(d=>d.activities));
 assert.equal(previewLodgingPlan(corrected.proposal.next,raw,{now}).status,'lodging_unchanged');
});
