import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openStore} from '../server/store.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createServer} from '../server/index.mjs';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {travelerReadModel} from '../server/traveler-read-model.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now;
const requestId='11111111-1111-4111-8111-111111111111';
const raw={requestId,destination:'Synthetic City',startDate:'2027-01-02',endDate:'2027-01-04',planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date:'2027-01-02',title:'Private appointment',place:'Private location',start:840,duration:60}],consent:true};
const dates=['2027-01-02','2027-01-03','2027-01-04'];
const card=(id,day)=>({id,name:'Park '+id,place:'Venue '+id,status:'tentative_review_window',planningVisitMinutes:45,planningWindows:{[day]:{start:'10:00',end:'18:00'}},sourceReview:{eligibleDates:[day],excludedDates:[],conflicts:[]},issues:[],fields:[{url:'https://example.org/event',field:'venue',value:'Venue '+id}]});
const result={activities:[card('a',dates[0]),card('b',dates[0]),card('c',dates[1]),card('d',dates[2])],preview:{trip:{days:[]}}};
const input=()=>normalizeGeneration(raw,{now});
test('three days generated without manual activities, fixed appointment untouched and no private base in discovery',()=>{const i=input();assert.ok(!JSON.stringify(i.discoveryInput).includes('Private'));const r=assembleItinerary(i,result);assert.equal(r.coverage.daysWithActivities,3);assert.equal(r.trip.days[0].activities.length,3);assert.equal(r.trip.days[0].activities.find(a=>a.fixed).start,840);assert.equal(r.trip.days[0].activities.find(a=>a.fixed).place,'Private location');assert.equal(r.trip.days[0].activities.filter(a=>!a.fixed).length,2);assert.equal(r.canApprove,false);assert.ok(r.daySummaries.flatMap(d=>d.timeline).every(t=>!t.verified));assert.equal(r.cost.total,null);assert.equal(r.trip.routes.length,0)});
test('invalid dates, overlapping fixed appointments, and forged confirmation rejected before research',()=>{for(const v of [{...raw,consent:false},{...raw,fixedAppointments:[...raw.fixedAppointments,...raw.fixedAppointments]},{...raw,planning:{...raw.planning,mode:'car'}},{...raw,fixedAppointments:[{...raw.fixedAppointments[0],bookingKey:'forged'}]}])assert.throws(()=>normalizeGeneration(v,{now}));});
test('no eligible candidates preserves empty days and reports reason instead of inventing activity',()=>{const r=assembleItinerary(input(),{activities:[{...card('closed',dates[1]),issues:['CLOSED'],status:'pending'}]});assert.equal(r.coverage.daysWithActivities,1);assert.equal(r.routeReviewAvailable,false);assert.ok(r.issues.some(i=>i.code==='NO_SCHEDULABLE_ACTIVITY'));assert.equal(r.withheld[0].reason,'CLOSED')});
test('hard budget with missing price does not invent free visit, fixed appointment remains',()=>{const i=normalizeGeneration({...raw,activityPreferences:{dailyAdmissionBudget:{currency:'EUR',amount:20}}},{now});const r=assembleItinerary(i,result);assert.equal(r.coverage.scheduledActivities,1);assert.ok(r.withheld.every(x=>x.reason==='PARTY_ADMISSION_ESTIMATE_UNKNOWN'));assert.equal(r.cost.total,null)});
test('durable attempt claim and cached replay, restart never repeats same request',async()=>{const store=openStore(':memory:');let n=0;const researcher=async()=>{n++;return result};try{const g=createItineraryGeneration({store,clock,researcher}),first=await g.generate(raw);assert.deepEqual(await g.generate(raw),first);assert.equal(n,1);assert.equal(store.list().length,0);await assert.rejects(g.generate({...raw,destination:'Different'}),{code:'GENERATION_REQUEST_ID_REUSED'});const restart=createItineraryGeneration({store,clock,researcher});await assert.rejects(restart.generate(raw),{code:'GENERATION_ATTEMPT_ALREADY_RECORDED'});assert.equal(n,1)}finally{store.close()}});
test('research failure cannot be automatically repeated, no saved trip',async()=>{const store=openStore(':memory:');let n=0;try{const g=createItineraryGeneration({store,clock,researcher:async()=>{n++;throw Error('synthetic')}});await assert.rejects(g.generate(raw));await assert.rejects(g.generate(raw),{code:'GENERATION_ATTEMPT_ALREADY_RECORDED'});assert.equal(n,1);assert.equal(store.list().length,0)}finally{store.close()}});
test('generated itinerary saves explicit party and destination only on approval',async()=>{
 const store=openStore(':memory:');
 let calls=0;
 const route=async x=>{
  calls++;
  if(x.mode==='walk'){
   return {status:'provider_response',source:'Google Maps',durationMinutes:5};
  }
  const ms=Date.parse(x.departureTime);
  return {status:'provider_response',source:'Google Maps',durationMinutes:10,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:new Date(ms+60000).toISOString(),arrivalTime:new Date(ms+600000).toISOString()},transitLine:{nameShort:'1'}}}]}]};
 };
 const metadata={destinationCity:'Synthetic City',destinationCountry:'Spain',travelers:{adults:2,children:1}};
 try{
  const researcher=async input=>{
   assert.equal(input.travelers,undefined);
   assert.equal(input.destinationCity,undefined);
   assert.equal(input.destinationCountry,undefined);
   return result;
  };
  const g=createItineraryGeneration({store,clock,researcher,route});
  const d=await g.generate({...raw,...metadata});
  assert.deepEqual(d.trip.travelers,metadata.travelers);
  const s=g.template(requestId);
  delete s.canApprove;
  let i=0;
  for(const day of s.days){
   for(const stop of day.stops){
    stop.placeId=stop.label==='Private lodging'?'base':'p'+(++i);
    stop.confirmed=true;
   }
  }
  s.days[0].legs[1].mode='transit';
  const r=await g.review(requestId,s);
  assert.equal(r.canApprove,true);
  assert.ok(r.legs.some(l=>l.mode==='transit'));
  assert.deepEqual(g.audit(requestId).routeReadiness,{reviewed:5,scheduled:5});
  assert.equal(r.note,'راجعنا أوقات التنقل. لا يعني ذلك أن الأنشطة مفتوحة أو متاحة.');assert.equal(r.audit,undefined);
  assert.equal(store.list().length,0);
  assert.throws(()=>g.approve(requestId,{reviewId:r.reviewId,acceptTentativeActivities:false}),{code:'GENERATION_APPROVAL_REQUIRED'});
  assert.equal(store.list().length,0);
  const saved=g.approve(requestId,{reviewId:r.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.bookingExecuted,false);
  assert.equal(store.list().length,1);
  const stored=store.get(d.trip.id);
  assert.deepEqual(stored.routes,[]);
  assert.equal(stored.days[0].activities.find(a=>a.fixed).start,840);
  assert.equal(stored.destination,raw.destination);
  assert.equal(stored.destinationCity,metadata.destinationCity);
  assert.equal(stored.destinationCountry,metadata.destinationCountry);
  assert.deepEqual(stored.travelers,metadata.travelers);
  const summary=travelerReadModel(stored,{now}).summary;
  assert.equal(summary.destination,raw.destination);
  assert.equal(summary.travelers,3);
  assert.deepEqual(summary.travelerParty,metadata.travelers);
  assertCurrentResponse('listTripSummaries',200,{trips:[summary]});
  assert.ok(store.getModel(d.trip.id).days[0].items.some(x=>x.kind==='transition'&&x.mode==='transit'));
  assert.throws(()=>g.approve(requestId,{reviewId:r.reviewId,acceptTentativeActivities:true}),{code:'GENERATION_ALREADY_SAVED'});
  assert.ok(calls>0);
 }finally{
  store.close();
 }
});
test('HTTP generation is authenticated; disabled default performs no work',async()=>{const store=openStore(':memory:'),token='test-generation-token-1234',server=createServer({store,env:{},token});server.listen(0,'127.0.0.1');await once(server,'listening');try{const url='http://127.0.0.1:'+server.address().port+'/itineraries/generate',post=auth=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(raw)});assert.equal((await post(false)).status,401);assert.equal((await post(true)).status,503);assert.equal(store.list().length,0)}finally{await new Promise(resolve=>server.close(resolve));store.close()}});

test('first generated approval retains confirmed IDs only in the owned store',async t=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});t.after(()=>store.close());
 const g=createItineraryGeneration({store,clock,researcher:async()=>result,route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})});
 const d=await g.generate(raw),selection=g.template(requestId);
 delete selection.canApprove;
 let index=0;
 for(const day of selection.days){
  for(const stop of day.stops){
   stop.placeId=stop.label==='Private lodging'?'base':'p'+(++index);
   stop.confirmed=true;
  }
 }
 const reviewed=await g.review(requestId,selection);
 assert.equal(reviewed.canApprove,true);
 assert.deepEqual(store.listConfirmedPlaces(d.trip.id),[]);
 g.approve(requestId,{reviewId:reviewed.reviewId,acceptTentativeActivities:true});
 const saved=store.listConfirmedPlaces(d.trip.id);
 assert.equal(saved.length,selection.days.reduce((n,day)=>n+day.stops.length,0));
 const model=store.getModel(d.trip.id);
 assert.ok(model.days.flatMap(day=>day.items.filter(item=>item.kind==='activity'||item.kind==='booking')).every(item=>typeof item.placeId==='string'));
 assert.deepEqual(store.get(d.trip.id).routes,[]);
});
test('invalid approved IDs roll back first trip and generation attempt',t=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});t.after(()=>store.close());
 const d=assembleItinerary(input(),result),trip={...d.trip,revision:d.trip.revision+1};
 assert.equal(store.claimGeneration(requestId,now),true);
 store.finishGeneration(requestId,'draft_ready');
 assert.throws(()=>store.createGeneratedTrip(requestId,trip,d.trip.revision,[],[trip.days[0].id],[{dayId:trip.days[0].id,stopId:'$start',label:trip.days[0].startPlace,placeId:'id',point:{latitude:1,longitude:2}}]),{code:'CONFIRMED_PLACE_INVALID'});
 assert.equal(store.get(trip.id),null);
 assert.deepEqual(store.listConfirmedPlaces(trip.id),[]);
 assert.equal(store.createGeneratedTrip(requestId,trip,d.trip.revision,[],[trip.days[0].id],[]),true);
});

test('generated daylight visit route distinguishes the published entrance from a generic selected place',async()=>{
 const store=openStore(':memory:');
 const point={latitude:41.98,longitude:2.82},record={...result.activities[0],planningWindowBasis:'daylight_estimate',planningEntrance:{name:'North gate',...point}};
 let matched=0;
 const route=async x=>{
  if(x.originPoint?.latitude===point.latitude||x.destinationPoint?.latitude===point.latitude){matched++;}
  return {status:'provider_response',source:'Google Maps',durationMinutes:5};
 };
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>({...result,activities:[record,...result.activities.slice(1)]}),route});
  const draft=await g.generate(raw);assert.equal(g.audit(requestId).daylight,1);assert.ok(!draft.note.includes('ضوء النهار'));
  const s=g.template(requestId);delete s.canApprove;
  for(const day of s.days)for(const st of day.stops){st.confirmed=true;st.placeId=st.label==='Private lodging'?'base':st.id.replaceAll(':','_').replaceAll('$','_');}
  const entrance=s.days.flatMap(d=>d.stops).find(st=>st.label===record.place);assert.ok(entrance);
  const generic=await g.review(requestId,s);assert.equal(generic.canApprove,true);assert.deepEqual(g.audit(requestId).entranceRoute,{matched:0,total:1});
  entrance.placeId='';entrance.point=point;
  const exact=await g.review(requestId,s);assert.equal(exact.canApprove,true);assert.deepEqual(g.audit(requestId).entranceRoute,{matched:1,total:1});assert.ok(matched>0);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('final schedule gate blocks a mismatched researched fixed slot before any route request',async()=>{
 const store=openStore(':memory:');let calls=0;
 const record={...result.activities[0],planningWindowBasis:'fixed_session',planningWindows:{[dates[0]]:{start:'10:00',end:'10:45'}}};
 const fake={id:record.id,title:record.name,place:record.place,start:660,duration:45,earliest:660,latest:705,fixed:true};
 const researchResult={...result,activities:[record,...result.activities.slice(1)],preview:{trip:{days:[{date:dates[0],activities:[fake]}]}}};
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>researchResult,route:async()=>{calls++;throw Error('must not route')}});
  const draft=await g.generate(raw);assert.ok(draft.issues.some(x=>x.code==='GENERATION_FIXED_SESSION_CHANGED'&&x.blocking));assert.equal(draft.routeReviewAvailable,false);
  assert.throws(()=>g.template(requestId),{code:'GENERATION_DRAFT_NOT_REVIEWABLE'});assert.equal(calls,0);assert.equal(store.list().length,0);
  assert.equal(draft.trip.days[0].activities.find(a=>a.id==='user-fixed-1').start,840);
 }finally{store.close()}
});

test('generated draft and route review report source evidence on allocated stops without exposing inspection journal',async()=>{
 const store=openStore(':memory:');
 const context={inspection:{pages:[]},destination:raw.destination,hosts:new Set(['example.org'])};
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>({...result,verificationContext:context}),route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})});
  const draft=await g.generate(raw);assert.deepEqual(g.audit(requestId).sourceReadiness,{total:4,scoped:0,corroborated:0});assert.equal(draft.audit,undefined);assert.equal(draft.note,'هذا برنامج مقترح. لم تُجرَ أي حجوزات، والأسعار والتوفر غير مؤكّدين.');assert.equal(draft.verificationContext,undefined);
  const selection=g.template(requestId);delete selection.canApprove;
  for(const day of selection.days){for(const stop of day.stops){stop.placeId=stop.label==='Private lodging'?'base':stop.id.replaceAll(':','_').replaceAll('$','_');stop.confirmed=true;}}
  const reviewed=await g.review(requestId,selection);assert.equal(reviewed.canApprove,true);assert.deepEqual(g.audit(requestId).sourceReadiness,{total:4,scoped:0,corroborated:0});assert.equal(reviewed.audit,undefined);assert.equal(reviewed.verificationContext,undefined);
 }finally{store.close()}
});

test('opt-in durable coordinator restores accepted edits after reopen, never repeats research or accepts old review',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-coordinator-restart-')),path=join(dir,'db.sqlite');
 let store=openOwnedStore(path,{ownerId:'owner_A',clock}),calls=0;
 const route=async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5});
 const services={durableDrafts:true,clock,researcher:async()=>{calls++;return result},route};
 function selection(g){
  const selected=g.template(requestId);delete selected.canApprove;
  for(const day of selected.days){for(const stop of day.stops){stop.placeId=stop.label==='Private lodging'?'base':stop.id.replaceAll(':','_').replaceAll('$','_');stop.confirmed=true;}}
  return selected;
 }
 try{
  let g=createItineraryGeneration({...services,store});
  const first=await g.generate(raw);
  const edit=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'b'});
  assert.equal(edit.status,'edit_preview');
  const accepted=g.editAccept(requestId,{editId:edit.editId,baseRevision:1});
  assert.equal(accepted.trip.revision,2);
  assert.ok(!accepted.trip.days.flatMap(d=>d.activities).some(a=>a.id==='b'));
  const reviewed=await g.review(requestId,selection(g));assert.equal(reviewed.canApprove,true);
  store.close();store=openOwnedStore(path,{ownerId:'owner_A',clock});
  g=createItineraryGeneration({...services,store});
  const restored=g.read(requestId);
  assert.deepEqual(restored.trip,accepted.trip);
  assert.equal(restored.trip.days[0].activities.find(a=>a.fixed).start,840);
  assert.deepEqual(restored.model,accepted.model);
  assert.deepEqual(await g.generate(raw),restored);
  assert.equal(calls,1);
  assert.equal(restored.expiresAt,first.expiresAt);
  assert.throws(()=>g.approve(requestId,{reviewId:reviewed.reviewId,acceptTentativeActivities:true}),{code:'ROUTE_REVIEW_REQUIRED'});
  await assert.rejects(g.generate({...raw,destination:'Other'}),{code:'GENERATION_REQUEST_ID_REUSED'});
  const fresh=await g.review(requestId,selection(g));
  assert.equal(fresh.canApprove,true);
  const saved=g.approve(requestId,{reviewId:fresh.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.status,'itinerary_saved');
  assert.equal(store.list().length,1);
  assert.equal(store.readGenerationDraft(requestId),null);
  assert.equal(store.readGenerationJob(requestId).status,'saved');
 }finally{store.close();rmSync(dir,{recursive:true,force:true})}
});
test('opt-in durable coordinator invalidates a pending edit on another process after accepted revision',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-coordinator-conflict-')),path=join(dir,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'owner_A',clock}),b=openOwnedStore(path,{ownerId:'owner_A',clock});
 const other=openOwnedStore(path,{ownerId:'owner_B',clock});
 const services={durableDrafts:true,clock,researcher:async()=>result};
 try{
  const g=createItineraryGeneration({...services,store:a}),second=createItineraryGeneration({...services,store:b});
  await g.generate(raw);
  const edit=second.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'a'});
  const newer=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'b'});
  g.editAccept(requestId,{editId:newer.editId,baseRevision:1});
  assert.throws(()=>second.editAccept(requestId,{editId:edit.editId,baseRevision:1}),{code:'GENERATION_EDIT_STALE'});
  assert.equal(second.read(requestId).trip.revision,2);
  assert.throws(()=>createItineraryGeneration({...services,store:other}).read(requestId),{code:'GENERATION_DRAFT_UNAVAILABLE'});
 }finally{other.close();b.close();a.close();rmSync(dir,{recursive:true,force:true})}
});

test('queued generation uses one existing pipeline after restart and exposes only local active execution',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-queued-worker-')),path=join(dir,'db.sqlite');
 let a=openOwnedStore(path,{ownerId:'owner_A',clock}),calls=0,release;
 const b=openOwnedStore(path,{ownerId:'owner_A',clock}),other=openOwnedStore(path,{ownerId:'owner_B',clock});
 const pending=new Promise(resolve=>{release=resolve});
 const services={durableDrafts:true,clock,researcher:async input=>{calls++;assert.ok(!JSON.stringify(input).includes('Private'));await pending;return result}};
 try{
  let g=createItineraryGeneration({...services,store:a});
  assert.deepEqual(g.acceptQueued(raw),{requestId,status:'queued'});
  assert.equal(calls,0);
  a.close();a=null;a=openOwnedStore(path,{ownerId:'owner_A',clock});
  g=createItineraryGeneration({...services,store:a});
  const peer=createItineraryGeneration({...services,store:b});
  const foreign=createItineraryGeneration({...services,store:other});
  assert.equal(peer.jobStatus(requestId).status,'queued');
  assert.equal(foreign.jobStatus(requestId),null);
  const work=g.runQueued(requestId);
  assert.equal(calls,1);
  assert.equal(g.jobStatus(requestId).status,'running');
  assert.equal(peer.jobStatus(requestId).status,'unknown_outcome');
  assert.equal(await peer.runQueued(requestId),null);
  assert.equal(await foreign.runQueued(requestId),null);
  await assert.rejects(g.runQueued(requestId),{code:'GENERATION_BUSY'});
  release();
  const draft=await work;
  assert.equal(draft.trip.days[0].activities.find(x=>x.fixed).start,840);
  assert.equal(peer.jobStatus(requestId).status,'draft_ready');
  assert.deepEqual(peer.read(requestId).trip,draft.trip);
  assert.equal(await peer.runQueued(requestId),null);
  assert.equal(peer.acceptQueued(raw).status,'draft_ready');
  assert.equal(calls,1);
 }finally{release();other.close();b.close();a?.close();rmSync(dir,{recursive:true,force:true})}
});
test('queued worker failure never hands off the same request again',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});let calls=0;
 try{
  const g=createItineraryGeneration({store,durableDrafts:true,clock,researcher:async()=>{calls++;throw Error('synthetic provider failure')}});
  assert.equal(g.acceptQueued(raw).status,'queued');
  await assert.rejects(g.runQueued(requestId),/synthetic provider failure/);
  assert.equal(g.jobStatus(requestId).status,'unknown_outcome');
  assert.equal(await g.runQueued(requestId),null);
  assert.equal(g.acceptQueued(raw).status,'unknown_outcome');
  assert.equal(calls,1);
 }finally{store.close()}
});

test('terminal journey checkpoint publishes the organized draft before runner returns; restart cannot repeat research',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-terminal-checkpoint-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock}),peer=openOwnedStore(path,{ownerId:'owner_A',clock});
 let calls=0;
 const env={RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'example.org'};
 const journeyRunner=async(state,{save})=>{
  calls++;
  state.status='running';
  state.stages['provider:discovery']={status:'started',startedAt:now};
  await save(state);
  state.stages['provider:discovery']={status:'completed',startedAt:now,completedAt:now,value:{private:'raw marker'}};
  state.status='completed';state.result=result;
  await save(state);
  assert.equal(peer.readGenerationProgress(requestId).status,'completed');
  assert.equal(peer.readGenerationDraft(requestId).job.status,'draft_ready');
  assert.ok(!JSON.stringify(peer.readGenerationDraft(requestId)).includes('raw marker'));
  throw Error('synthetic interruption after terminal commit');
 };
 try{
  const g=createItineraryGeneration({store,clock,env,durableDrafts:true,journeyRunner});
  assert.equal(g.acceptQueued(raw).status,'queued');
  await assert.rejects(g.runQueued(requestId),/synthetic interruption/);
  const restored=createItineraryGeneration({store:peer,clock,env,durableDrafts:true,journeyRunner});
  assert.equal(restored.jobStatus(requestId).status,'draft_ready');
  assert.equal(restored.read(requestId).trip.days[0].activities.find(a=>a.fixed).start,840);
  assert.equal(await restored.runQueued(requestId),null);
  assert.equal(calls,1);
 }finally{peer.close();store.close();rmSync(dir,{recursive:true,force:true})}
});

test('terminal draft write failure rolls back progress and result together',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-terminal-rollback-')),path=join(dir,'db.sqlite');
 const store=openOwnedStore(path,{ownerId:'owner_A',clock});
 const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(path);
 let calls=0;
 const env={RIHLA_GENERATION_ENABLED:'1',RIHLA_GENERATION_HOSTS:'example.org'};
 const journeyRunner=async(state,{save})=>{
  calls++;
  state.status='running';
  state.stages['provider:discovery']={status:'started',startedAt:now};
  await save(state);
  state.stages['provider:discovery']={status:'completed',startedAt:now,completedAt:now};
  state.status='completed';state.result=result;
  await save(state);
  return result;
 };
 try{
  db.exec("CREATE TRIGGER fail_terminal_draft BEFORE INSERT ON owned_generation_drafts BEGIN SELECT RAISE(ABORT,'terminal_write_failed'); END");
  const g=createItineraryGeneration({store,clock,env,durableDrafts:true,journeyRunner});
  assert.equal(g.acceptQueued(raw).status,'queued');
  await assert.rejects(g.runQueued(requestId),/terminal_write_failed/);
  assert.equal(store.readGenerationProgress(requestId).status,'running');
  assert.equal(store.readGenerationDraft(requestId),null);
  assert.equal(g.jobStatus(requestId).status,'unknown_outcome');
  db.exec('DROP TRIGGER fail_terminal_draft');
  assert.equal(await g.runQueued(requestId),null);
  assert.equal(calls,1);
 }finally{db.close();store.close();rmSync(dir,{recursive:true,force:true})}
});

test('fixed appointments have no arbitrary count limit and remain private and intact in the draft',()=>{
 const fixedAppointments=Array.from({length:22},(_,i)=>({date:raw.startDate,title:'Fixed '+i,place:'Same place',start:540+i*30,duration:30}));
 const normalized=normalizeGeneration({...raw,fixedAppointments},{now});
 const draft=assembleItinerary(normalized,{activities:[],preview:{trip:{days:[]}}});
 assert.equal(draft.trip.days[0].activities.length,22);
 assert.deepEqual(draft.trip.days[0].activities.map(a=>a.start),fixedAppointments.map(a=>a.start));
 assert.ok(!JSON.stringify(normalized.discoveryInput).includes('Same place'));
 assert.throws(()=>normalizeGeneration({...raw,fixedAppointments:[...fixedAppointments,{...fixedAppointments[0]}]},{now}),{code:'GENERATION_APPOINTMENT_CONFLICT'});
 assert.throws(()=>normalizeGeneration({...raw,fixedAppointments:[...fixedAppointments,{...fixedAppointments[0],start:1200}]},{now}),{code:'GENERATION_APPOINTMENT_CONFLICT'});
});
test('a physically valid minute-resolution day is not rejected by the generic stored-trip count guard',()=>{
 const fixedAppointments=Array.from({length:1001},(_,i)=>({date:raw.startDate,title:'A',place:'P',start:i,duration:1}));
 const normalized=normalizeGeneration({...raw,planning:{...raw.planning,start:0,end:1200},fixedAppointments},{now});
 const draft=assembleItinerary(normalized,{activities:[],preview:{trip:{days:[]}}});
 assert.equal(draft.trip.days[0].activities.length,1001);
 assert.equal(draft.trip.days[0].activities.at(-1).start,1000);
});

test('#401 generated draft exposes existing published venue evidence without new provider calls or claiming a verified entrance',async()=>{
 const store=openStore(':memory:');
 const source=structuredClone(result),record=source.activities[0];
 record.identity={activityId:record.id,venueName:record.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:record.place,point:{latitude:40,longitude:-3},pointKind:'published_location_not_verified_entrance',sources:[{url:'https://example.org/event'}]}]};
 let researchCalls=0;
 try{
  const g=createItineraryGeneration({store,clock,exposePreparedPlaces:true,researcher:async()=>{researchCalls++;return source},route:async()=>{throw new Error('no route until explicit review')}});
  const d=await g.generate(raw),p=d.preparedPlaces[0];
  assert.equal(d.preparedPlaces.length,1);
  assert.equal(p.originalPlace.source,'published_source');
  assert.equal(p.originalPlace.retention,'request_only');
  assert.equal(p.originalPlace.reviewRequired,true);
  assert.deepEqual(p.originalPlace.point,{latitude:40,longitude:-3});
  assert.equal(p.proposedPlace,null);
  assert.equal(p.savedPlaceId,null);
  const template=g.template(requestId);
  const stop=template.days.find(day=>day.dayId===p.dayId).stops.find(s=>s.id===p.stopId);
  assert.deepEqual(stop.originalPlace,p.originalPlace);
  assert.equal(stop.confirmed,false);
  assert.deepEqual(g.read(requestId).preparedPlaces,d.preparedPlaces);
  assert.equal(researchCalls,1);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('#401 optional generation preparation searches once per query, exposes uncertain proposals and never searches on read',async()=>{
 const store=openStore(':memory:'),queries=[];
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>result,preparePlaceSearch:async({query})=>{queries.push(query);return {status:'place_candidates',places:[{placeId:'synthetic-'+queries.length,name:query,address:'Synthetic address'}]}}});
  const d=await g.generate(raw);
  assert.ok(queries.length>0);
  assert.equal(new Set(queries).size,queries.length);
  assert.ok(d.preparedPlaces.some(p=>p.proposedPlace?.match==='uncertain'));
  assert.ok(d.preparedPlaces.every(p=>p.savedPlaceId===null));
  const count=queries.length,template=g.template(requestId);
  assert.ok(template.days.some(day=>day.stops.some(s=>s.proposedPlace?.match==='uncertain'&&s.confirmed===false)));
  assert.deepEqual(g.read(requestId).preparedPlaces,d.preparedPlaces);
  assert.deepEqual((await g.generate(raw)).preparedPlaces,d.preparedPlaces);
  assert.equal(queries.length,count);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('#401 internal prepared route preview does not call routing for incomplete matches',async()=>{
 const store=openStore(':memory:');
 let routes=0;
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>result,preparePlaceSearch:async()=>({status:'place_candidates',places:[{placeId:'candidate',name:'Museum',address:'Unknown address'}]}),route:async()=>{routes++;throw new Error('must not route uncertain endpoints')}});
  await g.generate(raw);
  const review=await g.reviewPrepared(requestId);
  assert.equal(review.status,'places_need_review');
  assert.equal(review.canApprove,false);
  assert.ok(review.missing.length>0);
  assert.equal(routes,0);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('#401 slow place preparation cannot block another generation or overwrite an accepted edit',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock}),queries=[];
 const secondId='22222222-2222-4222-8222-222222222222';
 let release,started;
 const pending=new Promise(resolve=>{release=resolve}),entered=new Promise(resolve=>{started=resolve});
 const g=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>result,preparePlaceSearch:async({query})=>{
  queries.push(query);
  if(queries.length===1){started();await pending}
  return {status:'place_candidates',places:[]};
 }});
 let first;
 try{
  first=g.generate(raw);
  await entered;
  const second=await g.generate({...raw,requestId:secondId});
  assert.equal(second.requestId,secondId);
  const edit=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'b'});
  const edited=g.editAccept(requestId,{editId:edit.editId,baseRevision:1});
  assert.equal(edited.trip.revision,2);
  release();
  const latest=await first;
  assert.equal(latest.trip.revision,2);
  assert.ok(!latest.trip.days.flatMap(d=>d.activities).some(a=>a.id==='b'));
  assert.equal(g.read(requestId).trip.revision,2);
  const count=queries.length;
  await g.refreshPreparedPlaces(requestId);
  assert.equal(queries.length,count);
 }finally{release();if(first){await first.catch(()=>{})}store.close()}
});
test('#401 internal output opt-out omits prepared place fields without changing default contract',async()=>{
 const store=openStore(':memory:');
 const source=structuredClone(result),record=source.activities[0];
 record.identity={activityId:record.id,venueName:record.place,locationStatus:'published_point_review_required',issues:[],venueObservations:[{name:record.place,point:{latitude:40,longitude:-3},pointKind:'published_location_not_verified_entrance',sources:[{url:'https://example.org/event'}]}]};
 try{
  const g=createItineraryGeneration({store,clock,exposePreparedPlaces:false,researcher:async()=>source});
  assert.equal((await g.generate(raw)).preparedPlaces,undefined);
  assert.ok(g.template(requestId).days.flatMap(d=>d.stops).every(s=>s.originalPlace===undefined));
 }finally{store.close()}
});

test('expanded coordinator accepts 28 records using trusted configuration and restores without research',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});let calls=0;
 const activities=Array.from({length:28},(_,i)=>({...card('expanded-'+i,dates[i%3]),status:'pending',issues:['DATE_SPECIFIC_WINDOW_REQUIRED']}));
 try{
  const g=createItineraryGeneration({store,clock,durableDrafts:true,modelBudgetProfile:'expanded_v1',researcher:async()=>{calls++;return {activities,preview:{trip:{days:[]}}}}});
  const draft=await g.generate(raw);
  assert.equal(draft.withheld.length,28);
  assert.equal(draft.researchBudget.providerRequests,5);
  assert.equal(draft.trip.days[0].activities.find(a=>a.fixed).start,840);
  const restored=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>{throw new Error('unexpected research')}});
  const read=restored.read(requestId);
  assert.equal(read.withheld.length,28);
  assert.deepEqual(read.researchBudget,draft.researchBudget);
  assert.equal(calls,1);
  assert.equal(store.list().length,0);
 }finally{store.close()}
});
test('legacy coordinator cannot be expanded by a research result field',async()=>{
 const store=openStore(':memory:');
 const activities=Array.from({length:28},(_,i)=>card('expanded-'+i,dates[i%3]));
 try{
  const g=createItineraryGeneration({store,clock,researcher:async()=>({activities,modelBudgetProfile:'expanded_v1'})});
  await assert.rejects(g.generate(raw),{code:'GENERATION_EVIDENCE_INVALID'});
  assert.equal(store.list().length,0);
 }finally{store.close()}
});

test('initial overnight base survives durable draft restoration and explicit approval without creating a booking',async()=>{
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});
 let calls=0;
 const services={store,clock,durableDrafts:true,researcher:async input=>{
  calls++;
  assert.ok(!JSON.stringify(input).includes('Private lodging'));
  return result;
 },route:async()=>({status:'provider_response',source:'Google Maps',durationMinutes:5})};
 try{
  const g=createItineraryGeneration(services),draft=await g.generate(raw);
  const plan={status:'user_planned',stays:[{id:'initial-base',name:'Private lodging',place:'Private lodging',checkInDate:dates[0],checkOutDate:dates[2],checkInMinute:null,checkOutMinute:null}]};
  assert.deepEqual(draft.trip.lodgingPlan,plan);
  assert.deepEqual(draft.model.lodgingPlan,plan);
  assert.deepEqual(draft.model.bookings,[]);
  assert.equal(store.list().length,0);
  const restored=createItineraryGeneration(services);
  assert.deepEqual(restored.read(requestId).trip.lodgingPlan,plan);
  assert.equal(calls,1);
  const selection=restored.template(requestId);delete selection.canApprove;
  let placeIndex=0;
  for(const day of selection.days){
   day.stops=day.stops.map(stop=>({id:stop.id,label:stop.label,placeId:stop.label==='Private lodging'?'base':'place-'+(++placeIndex),confirmed:true}));
  }
  const review=await restored.review(requestId,selection);
  assert.equal(review.canApprove,true);
  const saved=restored.approve(requestId,{reviewId:review.reviewId,acceptTentativeActivities:true});
  assert.equal(saved.bookingExecuted,false);
  assert.equal(saved.availabilityConfirmed,false);
  assert.deepEqual(store.get(saved.trip.id).lodgingPlan,plan);
  assert.deepEqual(store.getModel(saved.trip.id).bookings,[]);
  assert.equal(store.list().length,1);
 }finally{store.close()}
});
test('a single-day outing does not invent lodging; long base labels retain their exact location',()=>{
 const day=assembleItinerary(normalizeGeneration({...raw,endDate:dates[0]},{now}),{activities:[]});
 assert.equal(day.trip.lodgingPlan,undefined);
 const place='A'.repeat(250);
 const trip=assembleItinerary(normalizeGeneration({...raw,planning:{...raw.planning,basePlace:place}},{now}),result).trip;
 assert.equal(trip.lodgingPlan.stays[0].name.length,200);
 assert.equal(trip.lodgingPlan.stays[0].place,place);
 assert.equal(trip.days.at(-1).endPlace,place);
 assert.throws(()=>normalizeGeneration({...raw,planning:{...raw.planning,basePlace:'Invalid\nplace'}},{now}),{code:'GENERATION_INPUT_INVALID'});
});

test('legacy queued base whitespace is normalized consistently; lodging display does not split Unicode',()=>{
 const legacy=input();
 for(const day of legacy.days){day.startPlace='  Private lodging  ';day.endPlace='  Private lodging  '}
 const trip=assembleItinerary(legacy,result).trip;
 assert.equal(trip.lodgingPlan.stays[0].place,'Private lodging');
 assert.ok(trip.days.every(d=>d.startPlace==='Private lodging'&&d.endPlace==='Private lodging'));
 const place='A'.repeat(199)+'😀';
 const unicode=assembleItinerary(normalizeGeneration({...raw,planning:{...raw.planning,basePlace:place}},{now}),result).trip;
 assert.equal(unicode.lodgingPlan.stays[0].name,'A'.repeat(199));
 assert.equal(unicode.lodgingPlan.stays[0].place,place);
 assert.throws(()=>normalizeGeneration({...raw,planning:{...raw.planning,basePlace:'\tPrivate lodging'}},{now}),{code:'GENERATION_INPUT_INVALID'});
});
