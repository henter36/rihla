// End-to-end local HTTP acceptance using the same form and selection helpers
// as the mobile workspace, with the opt-in device fixture scenario.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import h from '../mobile/generation-form.cjs';
import p from '../mobile/trip-presentation.cjs';
import {createFixtureServer} from '../server/device-fixture.mjs';
test('three-day traveler journey: replacement, incomplete day, completion, mode conflict, review and save',async()=>{
 const f=createFixtureServer();f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 try{
  const base='http://127.0.0.1:'+f.server.address().port;
  const req=async(path,data,status=200)=>{
   const r=await fetch(base+path,{method:data===undefined?'GET':'POST',headers:{Authorization:'Bearer '+f.token,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)})});
   const j=await r.json();assert.equal(r.status,status,path+': '+JSON.stringify(j).slice(0,300));return j;
  };
  const {requestId}=await req('/itineraries/request-id'),path='/itineraries/'+requestId;
  const raw={...h.buildGeneration(h.journeyFixtureForm(),requestId,true),destinationCity:'Synthetic City',destinationCountry:'Synthetic Country',travelers:{adults:2,children:1}},initial=await req('/itineraries/generate',raw);
  assert.equal(initial.trip.destination,raw.destination);
  assert.equal(initial.coverage.daysWithActivities,3);assert.equal(initial.coverage.scheduledActivities,4);
  assert.deepEqual(initial.trip.days[0].activities.map(a=>a.id),['journey-park','user-fixed-1']);
  const protectedVisit=structuredClone(initial.trip.days[0].activities.find(a=>a.fixed));
  const baseline=(await req('/trips')).length;
  const replacement={kind:'replace',activityId:'journey-park'};
  const options=await req(path+'/edit-preview',h.candidateEdit(replacement,1));
  assert.deepEqual(options.options.map(x=>x.candidateId),['journey-museum']);
  const preview=await req(path+'/edit-preview',h.candidateEdit(replacement,1,'journey-museum'));
  assert.equal(preview.status,'replacement_preview');assert.deepEqual((await req(path)).trip,initial.trip);
  let draft=await req(path+'/edit-accept',{editId:preview.editId,baseRevision:1});
  assert.equal(draft.trip.revision,2);
  assert.equal(draft.trip.days[0].activities[0].id,'journey-museum');
  assert.deepEqual(draft.trip.days[0].activities.find(a=>a.fixed),protectedVisit);
  const remove=await req(path+'/edit-preview',h.draftEdit({kind:'remove',activityId:'journey-workshop'},2));
  draft=await req(path+'/edit-accept',{editId:remove.editId,baseRevision:2});
  assert.equal(draft.coverage.daysWithActivities,2);assert.equal(draft.routeReviewAvailable,false);
  const completion={kind:'complete',dayId:'d2'};
  const available=await req(path+'/edit-preview',h.candidateEdit(completion,3));
  assert.deepEqual(available.options.map(x=>x.candidateId),['journey-workshop']);
  const fill=await req(path+'/edit-preview',h.candidateEdit(completion,3,'journey-workshop'));
  assert.equal(fill.status,'completion_preview');
  draft=await req(path+'/edit-accept',{editId:fill.editId,baseRevision:3});
  assert.equal(draft.coverage.daysWithActivities,3);assert.equal(draft.trip.revision,4);assert.equal(draft.routeReviewAvailable,true);
  assert.deepEqual(draft.trip.days[2],initial.trip.days[2]);
  let s=p.routeSelection(await req(path+'/route-review'));
  for(const d of s.days)for(const stop of d.stops){
   const places=await req('/places/preview',{query:stop.label+' مدينة الاختبار الاصطناعية'});
   const match=places.places.find(v=>v.placeId===stop.label);assert.ok(match);stop.placeId=match.placeId;stop.confirmed=true;
  }
  assert.equal(p.selectionReady(s),true);s.compareBlockedMode=true;
  const blocked=await req(path+'/route-review',s,422);
  assert.equal(blocked.modeComparison.alternative.fitsWindow,true);assert.equal(blocked.modeComparison.alternative.mode,'transit');
  assert.equal(blocked.canApprove,false);assert.equal(h.approvalReady(draft,blocked,true),false);
  assert.equal((await req('/trips')).length,baseline);
  s=h.chooseComparedMode(s,blocked.modeComparison);
  const reviewed=await req(path+'/route-review',s);assert.equal(reviewed.canApprove,true);assert.equal(h.approvalReady(draft,reviewed,true),true);
  const saved=await req(path+'/approve',{reviewId:reviewed.reviewId,acceptTentativeActivities:true},201);
  assert.equal(saved.trip.destination,raw.destination);
  const summaries=await req('/me/trips');
  const summary=summaries.trips.find(x=>x.id===saved.trip.id);
  assert.equal(summary.destination,raw.destination);
  assert.equal(summary.destinationCity,raw.destinationCity);
  assert.equal(summary.destinationCountry,raw.destinationCountry);
  assert.equal(summary.travelers,3);
  assert.deepEqual(summary.travelerParty,raw.travelers);
  assert.deepEqual(saved.trip.travelers,raw.travelers);
  assert.equal(saved.bookingExecuted,false);assert.equal(saved.trip.revision,5);assert.equal((await req('/trips')).length,baseline+1);
  assert.deepEqual(saved.trip.days[0].activities.find(a=>a.fixed),protectedVisit);
  const model=await req('/trips/'+saved.trip.id+'/model');
  assert.equal(model.days.length,3);assert.equal(model.days[0].items.find(x=>x.kind==='transition').mode,'transit');
  assert.equal((await req(path)).status,'itinerary_saved');assert.deepEqual(saved.trip.routes,[]);
 }finally{await new Promise(resolve=>f.server.close(resolve))}
});
