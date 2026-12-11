import {referenceDraftEnvelope,referenceSavedEnvelope,referenceModelEnvelope,referenceBlockedEnvelope,referenceFixtureSummaries} from '../server/reference-journey-envelopes.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {generationJobAccess} from '../server/generation-job-store.mjs';
import {runReferencePlanFixture} from '../server/reference-plan-task-transport.mjs';
import {referenceFixtureJourneyAccess} from '../server/reference-fixture-journey.mjs';
import {completeReferenceFixtureFromResponse} from '../server/reference-fixture-integration.mjs';

const now=Date.parse('2027-01-01T00:00:00Z'),id='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const fact={basis:'model_estimate',citations:[]};
const place={name:'Fixture station',address:null,identity:fact,location:fact};
const endPlace={...place,name:'Fixture hotel'};
const visit={id:'v1',title:'Protected appointment',place,kind:'protected',protectedActivityId:'owned-1',
 start:600,durationMinutes:60,duration:fact,dateEvidence:fact,hours:fact,openingStart:null,openingEnd:null,
 summary:null,price:null,priceEvidence:fact,availability:'unknown',availabilityEvidence:fact,note:null};
const day={id:'d1',date:'2027-01-02',zone:'Europe/Madrid',city:'Fixture',start:540,end:720,
 startPlace:place,endPlace,visits:[visit],legs:[
 {id:'l1',fromId:'d1:start',toId:'v1',mode:'rail',departAt:'2027-01-02T09:00:00+01:00',
 arriveAt:'2027-01-02T09:45:00+01:00',durationMinutes:45,duration:fact,note:null},
 {id:'l2',fromId:'v1',toId:'d1:end',mode:'walk',departAt:'2027-01-02T11:00:00+01:00',
 arriveAt:'2027-01-02T11:30:00+01:00',durationMinutes:30,duration:fact,note:null}
 ],preliminaryOptions:[],freeTimeNote:null};
const rawPlan={schemaVersion:1,result:'plan',days:[day],question:null};
const ownedAppointments=[{id:'owned-1',date:day.date,zone:day.zone,title:visit.title,place:place.name,start:600,durationMinutes:60}];
function fixture(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-reference-integration-')),path=join(dir,'db.sqlite');
 const owner=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();owner.close();rmSync(dir,{recursive:true,force:true})});
 const store=generationJobAccess(db,'owner_A',{clock:()=>now,referenceFixtures:true});
 store.claimGenerationJob(id,'synthetic reference request');
 return {path,store,requestId:id,tripId,revision:1,expiresAt:now+1800000,ownedAppointments};
}
async function responseFor(value){
 const raw={status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]};
 return runReferencePlanFixture({request:'synthetic reference request'},
  {env:{OPENAI_MODEL:'fixture-discovery',RIHLA_PLAN_MODEL:'fixture-planning',OPENAI_API_KEY:'fixture'},fetcher:async()=>({ok:true,json:async()=>raw})});
}
test('offline provider response to durable native draft and reopen, with protected visit and mixed transport',async t=>{
 const f=fixture(t);
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(rawPlan)});
 assert.equal(result.status,'fixture_draft_stored');
 assert.equal(result.job.status,'draft_ready');
 assert.equal(result.plan.readiness,'conditional');
 const reopened=new DatabaseSync(f.path);
 try{
  const recovered=generationJobAccess(reopened,'owner_A',{clock:()=>now,referenceFixtures:true}).readReferenceGenerationFixture(id);
  assert.deepEqual(recovered.snapshot.referencePlan,result.plan);
  assert.deepEqual(recovered.snapshot.referencePlan.days[0].legs.map(l=>l.mode),['rail','walk']);
  assert.equal(recovered.snapshot.referencePlan.days[0].visits[0].protectedActivityId,'owned-1');
  assert.equal(recovered.snapshot.referencePlan.days[0].visits[0].start,600);
 }finally{reopened.close()}
});
test('model moving a protected appointment cannot complete a fixture',async t=>{
 const f=fixture(t),changed=structuredClone(rawPlan);
 changed.days[0].visits[0].start=601;
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(changed)});
 assert.equal(result.status,'fixture_review_needed');
 assert.ok(result.diagnostics.some(i=>i.code==='PROTECTED_CONFLICT'));
 assert.equal(f.store.readGenerationJob(id).status,'started');
 assert.equal(f.store.readReferenceGenerationFixture(id),null);
});
test('essential question never becomes a durable itinerary',async t=>{
 const f=fixture(t),question={schemaVersion:1,result:'needs_input',days:[],question:{question:'متى السفر؟',reason:'essential_date_missing'}};
 const result=completeReferenceFixtureFromResponse({...f,response:await responseFor(question)});
 assert.deepEqual(result,{status:'needs_input',...question.question});
 assert.equal(f.store.readReferenceGenerationFixture(id),null);
});

function journeyFixture(t,value=rawPlan){
 const dir=mkdtempSync(join(tmpdir(),'rihla-reference-journey-')),path=join(dir,'db.sqlite');
 const base=openOwnedStore(path,{ownerId:'owner_A',clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();base.close();rmSync(dir,{recursive:true,force:true})});
 let calls=0,at=now,context=ownedAppointments;
 const fetcher=async(_url,options)=>{
  calls++;
  const body=JSON.parse(options.body),input=JSON.parse(body.input);
  assert.equal(input.request,'synthetic reference request');
  assert.deepEqual(input.ownedAppointments,context);
  assert.equal(body.model,'fixture-planning');
  return {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]})};
 };
 const config={clock:()=>at,env:{RIHLA_PLAN_MODEL:'fixture-planning',OPENAI_API_KEY:'fixture'},
  fetcher,readOwnedAppointments:()=>context,referenceFixtures:true};
 const access=(db,ownerId='owner_A')=>referenceFixtureJourneyAccess(db,{...config,ownerId});
 return {db,path,config,access,calls:()=>calls,changeContext:rows=>{context=rows},advance:ms=>{at+=ms}};
}
const request={requestId:id,request:'synthetic reference request',consent:true,startDate:day.date,endDate:day.date,mode:'mixed'};
const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};

test('complete reference fixture journey: one dispatch, recover after reopening, approve and recover saved record',async t=>{
 const f=journeyFixture(t),a=f.access(f.db);
 assert.throws(()=>referenceFixtureJourneyAccess(f.db,{...f.config,ownerId:'owner_A',referenceFixtures:false}),{code:'REFERENCE_FIXTURE_ACCESS_REQUIRED'});
 assert.equal(a.recover(id),null);
 const draft=await a.start(request);
 assert.equal(draft.status,'draft_ready');
 assert.equal(draft.draftRevision,1);
 assert.equal(draft.referencePlan.readiness,'conditional');
 assert.equal(Object.hasOwn(draft,'snapshotFingerprint'),false);
 assert.equal(f.calls(),1);
 const reopened=new DatabaseSync(f.path);
 try{
  const b=f.access(reopened),other=f.access(reopened,'owner_B');
  assert.deepEqual(b.recover(id),draft);
  assert.deepEqual(await b.start(request),draft);
  assert.equal(f.calls(),1);
  await assert.rejects(b.start({...request,request:'different request'}),{code:'GENERATION_REQUEST_ID_REUSED'});
  assert.equal(other.recover(id),null);
  assert.throws(()=>other.approve(id,draft.draftTripId,approval),{code:'REFERENCE_APPROVAL_STALE'});
  assert.throws(()=>b.approve(id,draft.draftTripId,{...approval,baseRevision:2}),{code:'REFERENCE_APPROVAL_STALE'});
  const saved=b.approve(id,draft.draftTripId,approval);
  assert.equal(saved.status,'fixture_itinerary_saved');
  assert.deepEqual(b.get(draft.draftTripId).referencePlan,draft.referencePlan);
  assert.deepEqual(await b.start(request),{status:'saved',requestId:id,savedTripId:draft.draftTripId,revision:2});
  assert.equal(f.calls(),1);
  assert.equal(other.get(draft.draftTripId),null);
 }finally{reopened.close()}
});
test('changed protected context or expiry cannot approve a reference draft',async t=>{
 const f=journeyFixture(t),a=f.access(f.db),draft=await a.start(request);
 f.changeContext([{...ownedAppointments[0],start:601}]);
 assert.throws(()=>a.approve(id,draft.draftTripId,approval),{code:'REFERENCE_PROTECTED_CONFLICT'});
 assert.equal(a.recover(id).status,'draft_ready');
 f.advance(1800000);
 assert.equal(a.recover(id).status,'unavailable');
 assert.throws(()=>a.approve(id,draft.draftTripId,approval),{code:'REFERENCE_APPROVAL_STALE'});
 assert.equal(f.calls(),1);
});
test('completed question survives reopen and expires without another model call',async t=>{
 const question={schemaVersion:1,result:'needs_input',days:[],question:{question:'متى السفر؟',reason:'essential_date_missing'}};
 const f=journeyFixture(t,question),a=f.access(f.db);
 const expected={status:'needs_input',...question.question};
 assert.deepEqual(await a.start(request),expected);
 const reopened=new DatabaseSync(f.path);
 try{
  const b=f.access(reopened),other=f.access(reopened,'owner_B');
  assert.deepEqual(b.recover(id),expected);
  assert.deepEqual(await b.start(request),expected);
  assert.equal(other.recover(id),null);
  assert.equal(f.calls(),1);
  f.advance(1800000);
  assert.deepEqual(b.recover(id),{status:'unknown_outcome',requestId:id});
  assert.deepEqual(await b.start(request),{status:'unknown_outcome',requestId:id});
  assert.equal(f.calls(),1);
  assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 }finally{reopened.close()}

});

test('whole days from incomplete requested coverage survive reopen, but cannot be approved',async t=>{
 const f=journeyFixture(t),a=f.access(f.db);
 const extended={...request,endDate:'2027-01-04'};
 const partial=await a.start(extended);
 assert.equal(partial.status,'partial_plan');
 assert.deepEqual(partial.missingDates,['2027-01-03','2027-01-04']);
 assert.equal(partial.plan.days.length,1);
 assert.equal(partial.plan.days[0].visits[0].protectedActivityId,'owned-1');
 assert.equal(partial.plan.days[0].legs[0].mode,'rail');
 assert.throws(()=>a.approve(id,tripId,approval),{code:'REFERENCE_APPROVAL_STALE'});
 const reopened=new DatabaseSync(f.path);
 try{
  const b=f.access(reopened),other=f.access(reopened,'owner_B');
  assert.deepEqual(b.recover(id),partial);
  assert.deepEqual(await b.start(extended),partial);
  assert.equal(other.recover(id),null);
  assert.equal(f.calls(),1);
  f.advance(1800000);
  assert.deepEqual(b.recover(id),{status:'unknown_outcome',requestId:id});
  assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
 }finally{reopened.close()}
});
test('out-of-request dates preserve a diagnostic outcome but never an approvable draft',async t=>{
 const f=journeyFixture(t),a=f.access(f.db);
 const input={...request,startDate:'2027-01-03',endDate:'2027-01-04'};
 const result=await a.start(input);
 assert.equal(result.status,'review_needed');
 assert.deepEqual(result.diagnostics,[{code:'REFERENCE_DATE_COVERAGE_INVALID',dayId:null,subjectId:null}]);
 assert.deepEqual(referenceBlockedEnvelope(id,result),{requestId:id,status:'blocked',outcome:result});
 assert.throws(()=>referenceDraftEnvelope(result),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceBlockedEnvelope(id,{...result,diagnostics:[{code:'fake'}]}),{code:'REFERENCE_REVIEW_INVALID'});
 assert.throws(()=>a.approve(id,tripId,approval),{code:'REFERENCE_APPROVAL_STALE'});
 const reopened=new DatabaseSync(f.path);
 try{
  const b=f.access(reopened),other=f.access(reopened,'owner_B');
  assert.deepEqual(b.recover(id),result);
  assert.deepEqual(await b.start(input),result);
  assert.equal(other.recover(id),null);
  assert.equal(f.calls(),1);
  f.advance(1800000);
  assert.deepEqual(b.recover(id),{status:'unknown_outcome',requestId:id});
  assert.deepEqual(await b.start(input),{status:'unknown_outcome',requestId:id});
  assert.equal(reopened.prepare('SELECT COUNT(*) AS n FROM owned_generation_drafts').get().n,0);
  assert.equal(f.calls(),1);
 }finally{reopened.close()}
});

test('reference envelopes preserve the saved native plan and never dispatch during reopen',async t=>{
 const f=journeyFixture(t),a=f.access(f.db);
 const draft=await a.start(request),view=referenceDraftEnvelope(draft,{ownedAppointments,now});
 assert.deepEqual(view,{status:'itinerary_draft',requestId:id,expiresAt:draft.expiresAt,
  trip:{id:draft.draftTripId,revision:1},referencePlan:draft.referencePlan,canApprove:true,bookingExecuted:false});
 view.referencePlan.days[0].visits[0].start=601;
 assert.equal(referenceDraftEnvelope(a.recover(id),{ownedAppointments,now}).referencePlan.days[0].visits[0].start,600);
 assert.equal(referenceDraftEnvelope(draft).canApprove,false);
 assert.equal(referenceDraftEnvelope(draft,{ownedAppointments,now:Date.parse(draft.expiresAt)}).canApprove,false);
 assert.equal(referenceDraftEnvelope(draft,{ownedAppointments:[{...ownedAppointments[0],start:601}],now}).canApprove,false);
 const saved=referenceSavedEnvelope(a.approve(id,draft.draftTripId,approval));
 assert.deepEqual(saved,{status:'itinerary_saved',trip:{id:draft.draftTripId,revision:2},bookingExecuted:false});
 const reopened=new DatabaseSync(f.path);
 try{
  const b=f.access(reopened),other=f.access(reopened,'owner_B');
  assert.deepEqual(referenceModelEnvelope(b.get(saved.trip.id)),{kind:'private_reference_trip',
   id:saved.trip.id,revision:2,referencePlan:draft.referencePlan});
  const options={ownerId:'owner_A',now,referenceFixtures:true};
  const summaries=referenceFixtureSummaries(reopened,options);
  assert.deepEqual(summaries,[{kind:'private_reference_trip',id:saved.trip.id,revision:2,
   destination:day.city,destinationCity:day.city,destinationCountry:null,phase:'before',
   startDate:day.date,endDate:day.date,zone:day.zone,travelers:null,travelerParty:null,
   stages:{plan:{done:1,total:1},book:{done:null,total:null},link:{done:null,total:null},manage:{done:null,total:null}},actionCount:0,image:null}]);
  assert.deepEqual(referenceFixtureSummaries(reopened,{...options,ownerId:'owner_B'}),[]);
  assert.equal(referenceFixtureSummaries(reopened,{...options,now:Date.parse(day.date+'T12:00:00Z')})[0].phase,'during');
  assert.equal(referenceFixtureSummaries(reopened,{...options,now:Date.parse('2027-01-03T12:00:00Z')})[0].phase,'after');
  assert.throws(()=>referenceFixtureSummaries(reopened,{...options,referenceFixtures:false}),{code:'REFERENCE_ENVELOPE_INVALID'});
  assert.equal(other.get(saved.trip.id),null);
  assert.equal(other.recover(id),null);
  assert.equal(f.calls(),1);
 }finally{reopened.close()}
 assert.throws(()=>referenceDraftEnvelope({status:'unknown_outcome',requestId:id}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceSavedEnvelope({...saved,status:'fixture_itinerary_saved',tripId:saved.trip.id,
  revision:2,bookingExecuted:true,availabilityConfirmed:false}),{code:'REFERENCE_ENVELOPE_INVALID'});
});

test('reference blocked envelopes expose only the known question or whole partial days',async t=>{
 const f=journeyFixture(t),a=f.access(f.db);
 const partial=await a.start({...request,endDate:'2027-01-04'});
 assert.deepEqual(referenceBlockedEnvelope(id,partial),{requestId:id,status:'blocked',outcome:partial});
 const question={status:'needs_input',question:'متى السفر؟',reason:'essential_date_missing'};
 assert.deepEqual(referenceBlockedEnvelope(id,{...question,internal:'not public'}),{requestId:id,status:'blocked',outcome:question});
 assert.throws(()=>referenceBlockedEnvelope(id,{status:'unknown_outcome'}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceBlockedEnvelope(id,{...partial,missingDates:[]}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceBlockedEnvelope(id,{...partial,missingDates:['2027-02-30']}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceBlockedEnvelope(id,{...partial,missingDates:[day.date]}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceBlockedEnvelope(id,{...partial,missingDates:['2027-01-03','2027-01-03']}),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.throws(()=>referenceDraftEnvelope(partial),{code:'REFERENCE_ENVELOPE_INVALID'});
 assert.equal(f.calls(),1);
});

async function fixtureHttp(t,f,ownerId='owner_A'){
 const {createServer}=await import('node:http');
 const {createReferenceFixtureHttp}=await import('../server/reference-fixture-http.mjs');
 const scope={authorized:()=>true,assertLive(){}};
 const handler=createReferenceFixtureHttp({scope,journey:f.access(f.db,ownerId),clock:f.config.clock,
  readOwnedAppointments:f.config.readOwnedAppointments,referenceFixtures:true,
  summaries:()=>referenceFixtureSummaries(f.db,{ownerId,now:f.config.clock(),referenceFixtures:true})});
 const server=createServer((req,res)=>{
  if(req.headers.authorization!=='Bearer synthetic-token'){
   res.writeHead(401);res.end();return;
  }
  return handler(req,res);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections()}));
 const url='http://127.0.0.1:'+server.address().port;
 return async (path,body,authorized=true)=>{
  const response=await fetch(url+path,{method:body===undefined?'GET':'POST',
   headers:{...(authorized?{Authorization:'Bearer synthetic-token'}:{}),'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:response.status,cache:response.headers.get('Cache-Control'),
   body:response.status===401?null:await response.json()};
 };
}
test('reference fixture HTTP lifecycle: read, approve and recover native model without redispatch',async t=>{
 const f=journeyFixture(t),api=await fixtureHttp(t,f),other=await fixtureHttp(t,f,'owner_B');
 const jobs='/itineraries/jobs',draftPath='/itineraries/'+id;
 assert.equal((await api(jobs,request,false)).status,401);
 assert.equal(f.calls(),0);
 const first=await api(jobs,request);
 assert.equal(first.status,200);
 assert.equal(first.cache,'no-store');
 assert.equal(first.body.status,'draft_ready');
 assert.deepEqual(await api(jobs+'/'+id),first);
 assert.deepEqual(await api(jobs,request),first);
 assert.equal((await api(jobs,{...request,request:'different'})).status,409);
 assert.equal((await other(jobs+'/'+id)).status,404);
 assert.equal((await other(draftPath)).status,404);
 const draft=(await api(draftPath)).body;
 assert.equal(draft.canApprove,true);
 assert.equal(draft.referencePlan.days[0].visits[0].start,600);
 assert.equal((await api(draftPath+'/approve',{...approval,baseRevision:2})).status,409);
 const saved=await api(draftPath+'/approve',approval);
 assert.equal(saved.status,201);
 assert.equal(saved.body.bookingExecuted,false);
 const trip=saved.body.trip;
 assert.equal((await api(jobs+'/'+id)).body.savedTripId,trip.id);
 assert.equal((await api(draftPath+'/approve',approval)).status,409);
 assert.equal((await api('/me/trips')).body.trips[0].id,trip.id);
 assert.deepEqual((await api('/trips/'+trip.id+'/model')).body.referencePlan,draft.referencePlan);
 assert.equal((await other('/trips/'+trip.id+'/model')).status,404);
 assert.deepEqual((await other('/me/trips')).body,{trips:[]});
 assert.equal((await api('/trips/'+trip.id+'/bookings',{})).status,404);
 assert.equal(f.calls(),1);
});
test('reference fixture HTTP review result remains blocked and cannot be approved',async t=>{
 const f=journeyFixture(t),api=await fixtureHttp(t,f);
 const input={...request,startDate:'2027-01-03',endDate:'2027-01-04'};
 const jobs='/itineraries/jobs',draftPath='/itineraries/'+id;
 const result=await api(jobs,input);
 assert.equal(result.body.status,'blocked');
 assert.equal(result.body.outcome.status,'review_needed');
 assert.deepEqual(await api(jobs+'/'+id),result);
 assert.equal((await api(draftPath)).status,404);
 assert.equal((await api(draftPath+'/approve',approval)).status,409);
 f.advance(1800000);
 assert.equal((await api(jobs+'/'+id)).body.status,'unknown_outcome');
 assert.equal(f.calls(),1);
});

test('structured form reaches the reference model intact and reuses the same protected context on save',async t=>{
 const f=journeyFixture(t);
 const form={requestId:id,destination:'Fixture',startDate:day.date,endDate:day.date,consent:true,
  travelers:{adults:2,children:0},destinationCity:'Fixture',destinationCountry:'Fixture country',
  planning:{basePlace:place.name,zone:day.zone,start:540,end:720,mode:'transit'},
  activityPreferences:{interests:['culture'],maxDailyActivities:3},
  fixedAppointments:[{date:day.date,title:visit.title,place:place.name,start:600,duration:60}]};
 const expectedAppointments=[{...ownedAppointments[0],id:'user-fixed-1'}];
 const response=structuredClone(rawPlan);
 response.days[0].visits[0].protectedActivityId='user-fixed-1';
 response.days[0].endPlace=structuredClone(place);
 let calls=0,context=expectedAppointments;
 const access=database=>referenceFixtureJourneyAccess(database,{...f.config,ownerId:'owner_A',
  readOwnedAppointments:()=>context,fetcher:async(_url,options)=>{
   calls++;
   const input=JSON.parse(JSON.parse(options.body).input);
   assert.equal(input.destination,form.destination);
   assert.deepEqual(input.travelers,form.travelers);
   assert.deepEqual(input.days,[{date:day.date,zone:day.zone,start:540,end:720,
    startPlace:place.name,endPlace:place.name,mode:'transit'}]);
   assert.deepEqual(input.activityPreferences.interests,['culture']);
   assert.deepEqual(input.ownedAppointments,expectedAppointments);
   assert.equal(Object.hasOwn(input,'requestId'),false);
   return {ok:true,json:async()=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(response)}]}]})};
  }});
 const journey=access(f.db);
 await assert.rejects(journey.startForm({...form,fixedAppointments:[]}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.equal(calls,0);
 const draft=await journey.startForm(form);
 assert.equal(draft.status,'draft_ready');
 assert.equal(draft.referencePlan.days[0].end,720);
 assert.equal(draft.referencePlan.days[0].endPlace.name,place.name);
 assert.equal(draft.referencePlan.days[0].visits[0].protectedActivityId,'user-fixed-1');
 const reopened=new DatabaseSync(f.path);
 try{
  const recovered=access(reopened);
  assert.deepEqual(await recovered.startForm(form),draft);
  await assert.rejects(recovered.startForm({...form,travelers:{adults:3,children:0}}),{code:'GENERATION_REQUEST_ID_REUSED'});
  context=[{...expectedAppointments[0],start:601}];
  assert.throws(()=>recovered.approve(id,draft.draftTripId,approval),{code:'REFERENCE_PROTECTED_CONFLICT'});
  context=expectedAppointments;
  const saved=recovered.approve(id,draft.draftTripId,approval);
  assert.equal(saved.bookingExecuted,false);
  assert.deepEqual(recovered.get(saved.tripId).referencePlan,draft.referencePlan);
  assert.equal(calls,1);
 }finally{reopened.close()}
});

test('reference form review preserves a plan exceeding explicit time bounds without auto-correction',async t=>{
 const f=fixture(t),response=await responseFor(rawPlan);
 const result=completeReferenceFixtureFromResponse({...f,response,expectedDates:{
  startDate:day.date,endDate:day.date,days:[{date:day.date,zone:day.zone,start:540,end:690}]
 }});
 assert.equal(result.status,'fixture_review_needed');
 assert.deepEqual(result.diagnostics,[{code:'REFERENCE_REQUEST_WINDOW_CONFLICT',dayId:'d1'}]);
 assert.equal(result.plan.days[0].end,720);
 assert.equal(result.plan.days[0].visits[0].start,600);
 f.store.completeReferenceReviewFixture(id,{review:{plan:result.plan,diagnostics:result.diagnostics},expiresAt:f.expiresAt});
 const recovered=f.store.readReferenceQuestionFixture(id);
 assert.equal(recovered.status,'review_needed');
 assert.equal(referenceBlockedEnvelope(id,recovered).outcome.diagnostics[0].code,'REFERENCE_REQUEST_WINDOW_CONFLICT');
 assert.equal(f.store.readReferenceGenerationFixture(id),null);
});
test('reference form review checks the requested timezone before comparing local minutes',async t=>{
 const f=fixture(t),response=await responseFor(rawPlan);
 const result=completeReferenceFixtureFromResponse({...f,response,expectedDates:{
  startDate:day.date,endDate:day.date,days:[{date:day.date,zone:'Asia/Riyadh',start:540,end:720}]
 }});
 assert.equal(result.status,'fixture_review_needed');
 assert.deepEqual(result.diagnostics,[{code:'REFERENCE_REQUEST_ZONE_REVIEW',dayId:'d1'}]);
 assert.equal(result.plan.days[0].zone,day.zone);
});
test('model may propose a shorter day within the requested hours and keep its own mixed transit choices',async t=>{
 const f=fixture(t),response=await responseFor(rawPlan);
 const result=completeReferenceFixtureFromResponse({...f,response,expectedDates:{
  startDate:day.date,endDate:day.date,days:[{date:day.date,zone:day.zone,start:480,end:780,
   startPlace:'Different spelling',endPlace:'Different spelling',mode:'transit'}]
 }});
 assert.equal(result.status,'fixture_draft_stored');
 assert.equal(result.plan.days[0].start,540);
 assert.equal(result.plan.days[0].end,720);
 assert.deepEqual(result.plan.days[0].legs.map(leg=>leg.mode),['rail','walk']);
});
