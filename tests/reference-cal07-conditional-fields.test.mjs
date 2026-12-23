import test from 'node:test';
import assert from 'node:assert/strict';
import {projectWholeReferenceJourney} from '../server/reference-whole-journey-projection.mjs';
import {prepareWholeReferenceDraft} from '../server/reference-whole-journey-snapshot.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {ex,rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';
import {calibrationCase} from '../server/reference-whole-calibration-cases.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';

const project=(raw,input=ex.input,opts={})=>projectWholeReferenceJourney({
 response:response(raw),input,ownedAppointments:referenceWholeInput(input).ownedAppointments,...opts
});
const codes=result=>result.issues?.map(x=>x.code)??[];
const unknown={basis:'unknown',citations:[]};
test('a known-mode transfer with all timing unresolved remains a conditional journey, not an invented duration',()=>{
 const raw=rawPlan(),leg=raw.days[0].legs[0];
 Object.assign(leg,{departAt:null,arriveAt:null,durationMinutes:null,duration:unknown});
 const before=structuredClone(raw),p=project(raw);
 assert.equal(p.status,'conditional_draft',JSON.stringify(p.issues));
 assert.ok(p.pending.some(x=>x.subjectId===leg.id&&x.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'));
 const projected=p.journey.referencePlan.days[0].legs[0];
 assert.deepEqual([projected.departAt,projected.arriveAt,projected.durationMinutes],[null,null,null]);
 assert.deepEqual(raw,before);
 assert.equal(project(raw,ex.input,{legacyCal07:true}).status,'review_needed');
});
test('an event with independently unverified date and hours retains the original event and both legs',()=>{
 const raw=rawPlan(),day=raw.days[0],visit=day.visits[0];
 visit.kind='event';visit.dateEvidence={basis:'source_reported',citations:[{url:'https://museum.example/event',quote:'Unverified quoted date'}]};
 visit.hours=unknown;
 const result=project(raw);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const projected=result.journey.referencePlan.days[0];
 assert.equal(projected.visits[0].kind,'event');
 assert.deepEqual(projected.legs.map(x=>x.id),day.legs.map(x=>x.id));
 assert.equal(projected.visits[0].dateEvidence.verification,'unchecked');
 assert.equal(projected.visits[0].hours.basis,'unknown');
 assert.equal(projected.visits[0].availability,'unknown');
 assert.equal(projected.visits[0].readiness,'conditional');
 assert.equal(projected.preliminaryOptions.length,day.preliminaryOptions.length);
 assert.ok(result.pending.some(x=>x.code==='WHOLE_DAILY_EVENT_UNVERIFIED'&&x.subjectId===visit.id));
 const historical=project(raw,ex.input,{legacyCal07:true});
 assert.equal(historical.status,'review_needed');assert.ok(codes(historical).includes('WHOLE_DAILY_EVENT_REVIEW'));
 assert.equal(historical.candidate.referencePlan.days[0].visits.length,0);
});
test('unknown timing does not waive missing leg, unknown mode or real overlap',()=>{
 for(const change of [r=>r.days[0].legs.shift(),r=>{r.days[0].legs[0].mode=null},
  r=>{r.days[0].legs[0].arriveAt='2026-12-22T15:30:00+01:00'}]){
  const raw=rawPlan();Object.assign(raw.days[0].legs[0],{departAt:null,arriveAt:null,durationMinutes:null,duration:unknown});
  change(raw);assert.equal(project(raw).status,'review_needed');
 }
});
test('the actual night spent at the base after a verified same-day return remains the next morning anchor',()=>{
 const run='TYO-CAL-07-20270318',raw=calibrationTestClaims(run),{input}=calibrationCase(run);
 const j=raw.journey,group=j.lodging[0],hotel=group.chosenOptionId,old=raw.days[2],away=raw.days[5],day=raw.days[6];
 old.city=j.stops[0].city;old.startPlace=structuredClone(raw.days[1].startPlace);old.endPlace=structuredClone(raw.days[1].endPlace);
 j.dayBindings[2].stopId=j.stops[0].id;
 away.city=j.stops[1].city;away.startPlace=structuredClone(j.travelSegments[1].toPlace);away.endPlace=structuredClone(away.startPlace);
 j.stops[1].arrivalDate=away.date;j.stops[1].departureDate=away.date;j.dayBindings[5].stopId=j.stops[1].id;
 j.dayBindings[6].lodgingGroupId=group.id;
 const leg=day.legs.at(-1);day.legs.splice(-1,1,{...leg,id:'to-hotel',toId:hotel,departAt:null,arriveAt:null,durationMinutes:10},
 {...leg,fromId:hotel,departAt:null,arriveAt:null,durationMinutes:10});
 const result=project(raw,input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 assert.deepEqual(result.journey.lodging[0].nights,group.nights);
});

test('full-day excursion uses explicit main segment endpoint IDs and retains each original leg exactly once',()=>{
 const {raw,input,day}=fullExcursion(),before=structuredClone(raw),result=project(raw,input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const j=result.journey;assert.deepEqual(j.referencePlan.days[2].legs.map(l=>l.id),day.legs.map(l=>l.id));
 assert.deepEqual(j.travelSegments.map(s=>s.id),raw.journey.travelSegments.map(s=>s.id));
 assert.deepEqual(raw,before);
 const snapshot=prepareWholeReferenceDraft({tripId:input.requestId,revision:1,journey:j,
  context:{input,ownedAppointments:referenceWholeInput(input).ownedAppointments}});
 assert.deepEqual(snapshot.journey,j);
});
test('full-day main segment anchor errors and timing overlaps cannot pass',()=>{
 for(const alter of [
  x=>{x.day.legs[1].fromId='wrong-station'},
  x=>{x.day.legs[0].toId=x.back.id+':from'},
  x=>{x.day.legs[1].departAt=x.day.date+'T10:05:00+09:00';x.day.legs[1].durationMinutes=25},
  x=>{x.day.legs.reverse()},
  x=>{x.day.visits[0].start=590},
  x=>{x.day.legs[1].id=x.out.id}
 ]){
  const x=fullExcursion();alter(x);assert.equal(project(x.raw,x.input).status,'review_needed');
 }
});

import {readFileSync} from 'node:fs';
import {createCal07RepairServer} from '../server/reference-whole-device-fixture.mjs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
import {fullExcursion,createCal07RepairFixture} from './helpers/cal07-excursion.mjs';
function paired(t,fixture){
 const pair=createCal07RepairFixture({fixture});t.after(pair.cleanup);return pair;
}
async function hostCall(host){
 const base=await host.listen(),token=host.accounts[0].token;
 return async(path,body,status=200)=>{
  const r=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,250));return data;
 };
}
test('pinned CAL07 historical review is exact and private recovery saves, opens, edits and reads back with no dispatch',async t=>{
 const pair=paired(t),{input}=pair;
 assert.deepEqual(replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env}).projection,pair.report.projected);
 assert.throws(()=>createCal07RepairServer({...pair.options,claimSha256:'f'.repeat(64)}),{code:'CAL07_PRIVATE_REPAIR_REQUIRED'});
 const host=createCal07RepairServer(pair.options);t.after(()=>host.close());const call=await hostCall(host);
 assert.equal((await call('/health')).openaiConfigured,false);await call('/itineraries/jobs',input,403);
 const path='/itineraries/'+input.requestId;
 assert.equal((await call('/itineraries/jobs/'+input.requestId)).status,'draft_ready');
 const {journey,trip}=await call(path);
 assert.equal(journey.referencePlan.days[3].visits[0].kind,'event');
 assert.equal(journey.referencePlan.days.at(-1).legs[0].durationMinutes,null);
 await call(path+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const saved='/trips/'+trip.id,after=await call(saved+'/model');assert.deepEqual(after.journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:visit.start+15};
 const preview=await call(saved+'/reference-visit-edit/preview',command);
 await call(saved+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(saved+'/model');assert.equal(edited.revision,3);
 assert.deepEqual(edited.journey.travelSegments,journey.travelSegments);
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 assert.deepEqual(edited.journey.referencePlan.days.slice(2),journey.referencePlan.days.slice(2));
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
test('a pinned real contradiction remains unavailable and cannot be saved or dispatched',async t=>{
 const x=fullExcursion();x.day.legs[1].fromId='wrong-station';
 const pair=paired(t,x),host=createCal07RepairServer(pair.options);t.after(()=>host.close());
 const call=await hostCall(host);assert.equal((await call('/itineraries/jobs/'+x.input.requestId)).status,'unavailable');
 await call('/itineraries/jobs',x.input,403);assert.equal(host.generationCalls(),0);
});

test('canonical excursion station anchors support literal day aliases without creating daily main legs',()=>{
 const x=fullExcursion(),{day}=x;
 day.legs[0].fromId='start';day.legs.at(-1).toId='end';
 const p=project(x.raw,x.input);
 assert.equal(p.status,'conditional_draft',JSON.stringify(p.issues));
 const legs=p.journey.referencePlan.days[2].legs;
 assert.equal(legs[0].fromId,day.id+':start');assert.equal(legs.at(-1).toId,day.id+':end');
 assert.deepEqual(legs.map(l=>l.id),day.legs.map(l=>l.id));
});
test('a claimed numeric duration cannot become null merely to escape validation',()=>{
 const raw=rawPlan(),leg=raw.days[0].legs[0];
 leg.durationMinutes=null;leg.duration={basis:'model_estimate',citations:[]};
 assert.equal(project(raw).status,'review_needed');
});

import {stationReferenceExcursion} from './helpers/cal07-excursion.mjs';
import {normalizeWholeReferenceEndpoints} from '../server/reference-whole-endpoint-aliases.mjs';

test('raw V3 station suffix identifiers are resolved from the explicit round trip, not the station names',()=>{
 const x=stationReferenceExcursion(),{raw,day,out,back}=x,before=structuredClone(raw);
 const result=project(raw,x.input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const actual=result.journey.referencePlan.days[2];
 assert.deepEqual(actual.legs.map(l=>[l.id,l.fromId,l.toId]),[
  [day.legs[0].id,day.id+':start',out.id+':from'],
  [day.legs[1].id,out.id+':to',day.visits[0].id],
  [day.legs[2].id,day.visits[0].id,day.visits[1].id],
  [day.legs[3].id,day.visits[1].id,back.id+':from'],
  [day.legs[4].id,back.id+':to',day.id+':end']
 ]);
 assert.deepEqual(actual.legs.map(l=>[l.mode,l.departAt,l.arriveAt,l.durationMinutes,l.note]),
  day.legs.map(l=>[l.mode,l.departAt,l.arriveAt,l.durationMinutes,l.note]));
 assert.deepEqual(result.journey.travelSegments.map(s=>[s.id,s.fromPlace.name,s.toPlace.name]),
  raw.journey.travelSegments.map(s=>[s.id,s.fromPlace.name,s.toPlace.name]));
 assert.deepEqual(raw,before);
 assert.equal(project(raw,x.input,{legacyCal07:true,legacyIncompleteBoundaries:true}).status,'review_needed');
});

test('a raw station reference with missing, conflicting, mixed, reused or misordered explicit identity stays review-only',()=>{
 for(const [name,alter] of [
  ['no explicit suffix',x=>{x.out.fromPlace.name='station-A'}],
  ['wrong reverse reference',x=>{x.back.toPlace.name='Synthetic base (station-C)'}],
  ['same reference both stations',x=>{x.out.toPlace.name='Synthetic away (station-A)';x.back.fromPlace.name='Synthetic away (station-A)'}],
  ['not a terminal suffix',x=>{x.out.fromPlace.name+=' trailing text'}],
  ['two competing explicit references',x=>{x.out.fromPlace.name='Synthetic base (station-C) (station-A)'}],
  ['same explicit reference repeated',x=>{x.out.fromPlace.name='Synthetic base (station-A) (station-A)'}],
  ['case mismatch',x=>{x.day.legs[0].toId='Station-A'}],
  ['mixed canonical and raw',x=>{x.day.legs[0].toId=x.out.id+':from'}],
  ['collision with visit',x=>{x.day.visits[1].id='station-A'}],
  ['collision with lodging',x=>{x.raw.journey.lodging[0].options[0].id='station-B'}],
  ['station occurrence elsewhere',x=>{x.raw.days[1].legs[0].toId='station-A'}],
  ['competing main endpoint',x=>{x.raw.journey.travelSegments[0].toPlace.name='Other proposed terminal (station-A)'}],
  ['competing main endpoint with multiple references',x=>{x.raw.journey.travelSegments[0].toPlace.name='Other proposed terminal (station-A) (station-C)'}],
  ['duplicate raw occurrence',x=>{x.day.legs[2].fromId='station-A'}],
  ['swapped raw pair',x=>{[x.day.legs[0],x.day.legs[3]]=[x.day.legs[3],x.day.legs[0]]}],
  ['overlap at the outbound station',x=>{x.day.legs[0].arriveAt=x.day.date+'T09:20:00+09:00';x.day.legs[0].durationMinutes=20}],
  ['wrong main direction',x=>{x.out.fromStopId=x.out.toStopId}]
 ]){
  const x=stationReferenceExcursion();alter(x);
  const before=structuredClone(x.raw),result=project(x.raw,x.input);
  assert.equal(result.status,'review_needed',name);
  assert.deepEqual(x.raw,before,name);
  const normalized=normalizeWholeReferenceEndpoints(x.raw).plan.days[2];
  // A failed proof must not replace any raw station reference with an
  // inferred main segment endpoint, even in the review-only candidate.
  for(const leg of normalized.legs){
   const original=x.day.legs.find(l=>l.id===leg.id);
   if(original?.fromId.startsWith('station-'))assert.equal(leg.fromId,original.fromId,name);
   if(original?.toId.startsWith('station-'))assert.equal(leg.toId,original.toId,name);
  }
 }
});

test('pinned historical raw station report is recovered without rewriting either file or dispatching',async t=>{
 const x=stationReferenceExcursion(),pair=paired(t,x),{input}=pair;
 assert.deepEqual(replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env}).projection,pair.report.projected);
 const host=createCal07RepairServer(pair.options);t.after(()=>host.close());const call=await hostCall(host);
 assert.equal((await call('/itineraries/jobs/'+input.requestId)).status,'draft_ready');
 const path='/itineraries/'+input.requestId,{journey,trip}=await call(path);
 assert.equal(journey.referencePlan.days[3].visits[0].kind,'event');
 assert.equal(journey.referencePlan.days.at(-1).legs[0].durationMinutes,null);
 await call(path+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 const saved='/trips/'+trip.id,opened=await call(saved+'/model');assert.deepEqual(opened.journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:visit.start+15};
 const preview=await call(saved+'/reference-visit-edit/preview',command);
 await call(saved+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(saved+'/model');assert.equal(edited.revision,3);
 assert.deepEqual(edited.journey.referencePlan.days.slice(2),journey.referencePlan.days.slice(2));
 assert.deepEqual(edited.journey.travelSegments,journey.travelSegments);
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);
 assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});

import {checkoutStartReturn} from './helpers/cal07-excursion.mjs';

test('raw repeated start on checkout after a day trip resolves only the connected intermediate prior hotel',()=>{
 const {raw,input,checkout,hotel,visit}=checkoutStartReturn(),before=structuredClone(raw);
 const result=project(raw,input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const day=result.journey.referencePlan.days[6];
 assert.deepEqual(day.legs.map(l=>[l.id,l.fromId,l.toId]),[
  [checkout.legs[0].id,checkout.id+':start',visit.id],
  [checkout.legs[1].id,visit.id,hotel.id],
  [checkout.legs[2].id,hotel.id,checkout.id+':end']]);
 assert.deepEqual(day.legs.map(l=>[l.departAt,l.arriveAt,l.durationMinutes,l.note]),checkout.legs.map(l=>[l.departAt,l.arriveAt,l.durationMinutes,l.note]));
 assert.deepEqual(result.journey.lodging.map(g=>[g.id,g.stopId,g.chosenOptionId,g.nights]),raw.journey.lodging.map(g=>[g.id,g.stopId,g.chosenOptionId,g.nights]));
 assert.deepEqual(raw,before);
 assert.equal(project(raw,input,{legacyCal07:true}).status,'review_needed');
});

test('raw start return after day trip recovers the pinned report without a second request or rewriting original evidence',async t=>{
 const fixture=checkoutStartReturn(),pair=paired(t,fixture),{input}=pair;
 assert.deepEqual(replayWholeReferencePilot(pair.claimText,pair.reportText,{env:pair.env}).projection,pair.report.projected);
 const host=createCal07RepairServer(pair.options);t.after(()=>host.close());const call=await hostCall(host);
 assert.equal((await call('/itineraries/jobs/'+input.requestId)).status,'draft_ready');
 const path='/itineraries/'+input.requestId,{journey,trip}=await call(path);
 assert.equal(journey.referencePlan.days[6].legs[1].toId,fixture.hotel.id);
 assert.equal(journey.referencePlan.days[6].legs[2].fromId,fixture.hotel.id);
 assert.equal(journey.referencePlan.days[3].visits[0].kind,'event');
 assert.equal(journey.referencePlan.days.at(-1).legs[0].durationMinutes,null);
 await call(path+'/approve',{baseRevision:1,saveMode:'planning',acceptTentativeActivities:true},201);
 assert.equal((await call('/me/trips')).trips[0].id,trip.id);
 const saved='/trips/'+trip.id;assert.deepEqual((await call(saved+'/model')).journey,journey);
 const visit=journey.referencePlan.days[1].visits[0],command={baseRevision:2,activityId:visit.id,proposedStart:visit.start+15};
 const preview=await call(saved+'/reference-visit-edit/preview',command);
 await call(saved+'/reference-visit-edit/approve',{...command,previewFingerprint:preview.previewFingerprint});
 const edited=await call(saved+'/model');assert.equal(edited.revision,3);
 assert.deepEqual(edited.journey.referencePlan.days.slice(2),journey.referencePlan.days.slice(2));
 assert.deepEqual(edited.journey.travelSegments,journey.travelSegments);
 assert.deepEqual(edited.journey.lodging,journey.lodging);
 assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});

test('a repeated start does not authorize an ambiguous hotel anchor, disconnected return or incompatible times',()=>{
 for(const [name,alter] of [
  ['different hotel name',x=>{x.checkout.startPlace.name='Other hotel'}],
  ['different chosen hotel',x=>{x.raw.journey.lodging[0].chosenOptionId='m1-b'}],
  ['no selected hotel',x=>{x.raw.journey.lodging[0].chosenOptionId=null}],
  ['conflicting address',x=>{x.checkout.startPlace.address='Different address'}],
  ['unmatched address',x=>{x.checkout.startPlace.address=null}],
  ['competing option with same anchor',x=>{Object.assign(x.raw.journey.lodging[0].options[1],{name:x.hotel.name,address:x.hotel.address})}],
  ['duplicate hotel identity',x=>{x.raw.journey.lodging[0].options[1].id=x.hotel.id}],
  ...['origin','day-trip-out:from','station-A'].map(id=>['reserved transport identity '+id,x=>{
   x.hotel.id=id;x.raw.journey.lodging[0].chosenOptionId=id;
  }]),
  ['colliding day alias',x=>{x.checkout.visits[0].id='start'}],
  ['mixed canonical and literal start',x=>{x.checkout.legs[0].fromId=x.checkout.id+':start'}],
  ['unlinked return',x=>{x.checkout.legs[2].fromId='other-anchor'}],
  ['wrong return point',x=>{x.checkout.legs[1].toId='other-anchor'}],
  ['extra unpaired return',x=>{x.checkout.legs.push({...x.checkout.legs[1],id:'extra-return'})}],
  ['self loop',x=>{x.checkout.legs[1].fromId='start'}],
  ['overlap with visit window',x=>{x.checkout.legs[1].departAt=x.checkout.date+'T10:45:00+09:00';x.checkout.legs[1].arriveAt=x.checkout.date+'T11:00:00+09:00'}],
  ['intermediate legs overlap',x=>{x.checkout.legs[2].departAt=x.checkout.date+'T11:05:00+09:00';x.checkout.legs[2].arriveAt=x.checkout.date+'T11:50:00+09:00'}],
  ['prior lodging not bound',x=>{x.raw.journey.dayBindings[5].lodgingGroupId=null}],
  ['prior lodging night missing',x=>{x.raw.journey.lodging[0].nights.pop()}]
 ]){
  const x=checkoutStartReturn();alter(x);const before=structuredClone(x.raw);
  assert.equal(project(x.raw,x.input).status,'review_needed',name);
  assert.deepEqual(x.raw,before,name);
  const normalized=normalizeWholeReferenceEndpoints(x.raw).plan.days[6];
  const original=x.checkout.legs[1];
  assert.equal(normalized.legs.find(l=>l.id===original.id)?.toId,original.toId,name);
  assert.equal(normalized.legs.find(l=>l.id===x.checkout.legs[2].id)?.fromId,x.checkout.legs[2].fromId,name);
 }
});

test('a proven return preserves unresolved times and known durations without inventing a timestamp',()=>{
 const x=checkoutStartReturn();
 for(const leg of x.checkout.legs){leg.departAt=null;leg.arriveAt=null}
 const result=project(x.raw,x.input);
 assert.equal(result.status,'conditional_draft',JSON.stringify(result.issues));
 const actual=result.journey.referencePlan.days[6].legs;
 assert.deepEqual(actual.map(l=>[l.departAt,l.arriveAt,l.durationMinutes]),x.checkout.legs.map(l=>[null,null,l.durationMinutes]));
 assert.equal(actual[1].toId,x.hotel.id);assert.equal(actual[2].fromId,x.hotel.id);
});


test('a pinned repeated start with an incompatible return remains unavailable with zero dispatch',async t=>{
 const x=checkoutStartReturn();x.checkout.legs[2].departAt=x.checkout.date+'T11:05:00+09:00';x.checkout.legs[2].arriveAt=x.checkout.date+'T11:50:00+09:00';
 const pair=paired(t,x),host=createCal07RepairServer(pair.options);t.after(()=>host.close());const call=await hostCall(host);
 assert.equal((await call('/itineraries/jobs/'+x.input.requestId)).status,'unavailable');
 await call('/itineraries/jobs',x.input,403);assert.equal(host.generationCalls(),0);
 assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
});
