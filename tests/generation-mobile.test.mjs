import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import h from '../mobile/generation-form.cjs';
import p from '../mobile/trip-presentation.cjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),id='11111111-1111-4111-8111-111111111111';
test('form emits exact generation contract and preserves private fixed appointments',()=>{const f=h.initialForm(true,now);f.fixed=[{date:f.startDate,title:'Private',place:'fixture-fixed',start:'12:00',duration:'30'}];f.interests=['nature'];const r=h.buildGeneration(f,id,true,now);assert.equal(r.fixedAppointments[0].start,720);assert.equal(r.planning.start,540);assert.deepEqual(r.activityPreferences.interests,['nature']);assert.equal(r.consent,true)});
test('invalid dates, mode, consent and overlapping appointments rejected locally',()=>{const f=h.initialForm(true,now);for(const x of [{...f,startDate:'2026-12-31'},{...f,endDate:'2027-02-01'},{...f,mode:'car'},{...f,start:'25:00'},{...f,maxDailyActivities:'100'}])assert.throws(()=>h.buildGeneration(x,id,true,now));assert.throws(()=>h.buildGeneration(f,id,false,now));const a={date:f.startDate,title:'X',place:'Y',start:'12:00',duration:'30'};assert.throws(()=>h.buildGeneration({...f,fixed:[a,a]},id,true,now))});
test('draft edits use exact revision and approval requires two unexpired references and acceptance',()=>{assert.deepEqual(h.draftEdit({kind:'move',activityId:'a',dayId:'d1',start:'10:00'},2),{kind:'move',baseRevision:2,dayId:'d1',activityId:'a',start:600});const d={status:'itinerary_draft',routeReviewAvailable:true,expiresAt:new Date(now+1000).toISOString()},r={canApprove:true,reviewId:id,expiresAt:new Date(now+500).toISOString()};assert.equal(h.approvalReady(d,r,true,now),true);assert.equal(h.approvalReady(d,r,false,now),false);assert.equal(h.approvalReady(d,r,true,now+501),false)});
test('fixture full generation contract: authenticated ID, draft, recovery, edit, route review, save',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port;
  const request=async(path,data)=>{const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});const j=await r.json();assert.ok(r.ok,JSON.stringify(j));return j};
  assert.equal((await fetch(base+'/itineraries/request-id')).status,401);
  const {requestId}=await request('/itineraries/request-id'),form=h.initialForm(true),raw=h.buildGeneration(form,requestId,true);
  const d=await request('/itineraries/generate',raw),path='/itineraries/'+requestId;
  assert.equal(d.coverage.daysWithActivities,2);assert.equal((await request('/trips')).length,1);assert.equal((await request(path)).trip.id,d.trip.id);
  const ep=await request(path+'/edit-preview',h.draftEdit({kind:'add',dayId:'d1',title:'Test private event',place:'fixture-extra',duration:'15',start:'17:00'},d.trip.revision));
  assert.equal(ep.status,'edit_preview');const edited=await request(path+'/edit-accept',{editId:ep.editId,baseRevision:d.trip.revision});assert.equal(edited.trip.revision,2);
  const s=p.routeSelection(await request(path+'/route-review'));for(const day of s.days)for(const stop of day.stops){stop.placeId=stop.label;stop.confirmed=true}
  assert.equal(p.selectionReady(s),true);const review=await request(path+'/route-review',s);assert.equal(review.canApprove,true);assert.equal(h.approvalReady(edited,review,true),true);
  const saved=await request(path+'/approve',{reviewId:review.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.bookingExecuted,false);assert.equal((await request('/trips')).length,2);assert.equal((await request(path)).status,'itinerary_saved');
  const m=await request('/trips/'+saved.trip.id+'/model');assert.equal(m.revision,3);assert.ok(m.days[0].items.some(x=>x.title==='Test private event'));
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});

const template=(revision=1,departure=540,deadline=570)=>({tripId:'trip',baseRevision:revision,fingerprint:'revision-'+revision,days:[{dayId:'d1',date:'2027-01-03',zone:'Europe/Madrid',stops:[{id:'$start',label:'Base'},{id:'a',label:'Park'}],legs:[{transitionId:'edge',from:'$start',to:'a',departure,deadline,mode:'walk'}]}]});
const comparison={dayId:'d1',transitionId:'edge',selectedMode:'walk',departure:540,deadline:570,selectedArrival:595,alternative:{mode:'transit',status:'provider_estimate',fitsWindow:true,arrival:560},canApprove:false};
test('mobile mode comparison is explicit and cannot apply stale or infeasible results',()=>{
 const selection=p.routeSelection(template());selection.compareBlockedMode=true;
 const next=h.chooseComparedMode(selection,comparison);
 assert.equal(next.days[0].legs[0].mode,'transit');assert.equal(selection.days[0].legs[0].mode,'walk');assert.equal(next.compareBlockedMode,true);
 assert.equal(h.approvalReady({status:'itinerary_draft',routeReviewAvailable:true,expiresAt:new Date(now+1000).toISOString()},comparison,true,now),false);
 for(const v of [{...comparison,deadline:571},{...comparison,alternative:{...comparison.alternative,fitsWindow:false}},{...comparison,alternative:{...comparison.alternative,arrival:580}},{...comparison,selectedMode:'transit'}])assert.throws(()=>h.chooseComparedMode(selection,v));
});
test('mobile repair acceptance binds draft revision and reuses only unchanged confirmed identities with fresh times',()=>{
 const d={status:'itinerary_draft',trip:{id:'trip',revision:1}},repair={status:'route_repair_preview',editId:id,saved:false,canApprove:false,routeReviewRequired:true,changes:[{activityId:'a',from:570,to:595}],proposal:{baseRevision:1,next:{id:'trip'}}};
 assert.deepEqual(h.repairAcceptance(d,repair),{editId:id,baseRevision:1});
 assert.throws(()=>h.repairAcceptance({...d,trip:{...d.trip,revision:2}},repair));
 const prior=p.routeSelection(template());prior.compareBlockedMode=true;prior.days[0].stops.forEach(x=>{x.placeId=x.label;x.confirmed=true});prior.days[0].legs[0].mode='transit';
 const fresh=h.repairSelection(template(2,540,595),prior);
 assert.equal(fresh.baseRevision,2);assert.equal(fresh.fingerprint,'revision-2');assert.equal(fresh.days[0].legs[0].deadline,595);assert.equal(fresh.days[0].legs[0].mode,'transit');assert.equal(p.selectionReady(fresh),true);
 const changed=template(2,540,595);changed.days[0].stops[1].label='Different park';
 const reset=h.repairSelection(changed,prior);assert.equal(reset.days[0].stops[1].confirmed,false);assert.equal(reset.days[0].legs[0].mode,'walk');assert.equal(p.selectionReady(reset),false);
 assert.equal(p.selectionReady(h.repairSelection(template(3,540,595),prior)),false);
});
