import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';
import {createWholeReferenceFixtureServer} from '../server/reference-whole-device-fixture.mjs';

const sample=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const now=Date.parse('2026-12-18T12:00:00Z');
const jobs='/itineraries/jobs',id=sample.input.requestId;
const draftPath='/itineraries/'+id;
const approvePath=draftPath+'/approve';
const statusPath=jobs+'/'+id;
const approval={saveMode:'planning',baseRevision:1,acceptTentativeActivities:true};
function form(){
 const input=structuredClone(sample.input);
 delete input.originCountry;
 return {...input,travelers:{adults:2,children:0},planning:{},activityPreferences:{interests:[]},fixedAppointments:[]};
}
async function setup(t){
 let at=now;
 const fixture=createWholeReferenceFixtureServer({clock:()=>at});
 t.after(()=>fixture.close());
 const base=await fixture.listen();
 const [a,b]=fixture.accounts;
 function client(account){
  return async(path,body,method=body===undefined?'GET':'POST')=>{
   const headers={Authorization:'Bearer '+account.token};
   if(body!==undefined)headers['Content-Type']='application/json';
   const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
   return {status:response.status,body:await response.json(),cache:response.headers.get('cache-control')};
  };
 }
 return {fixture,base,a,b,one:client(a),two:client(b),expire:value=>{at=value}};
}
async function waitReady(client){
 for(let i=0;i<30;i++){
  const {status,body}=await client(statusPath);
  assert.equal(status,200);
  if(body.status==='draft_ready')return body;
  assert.equal(body.status,'running');
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 throw new Error('fixture draft not ready');
}

test('actual loopback HTTP carries the whole request, publishes the draft, saves once and reads the same journey',async t=>{
 const {fixture,base,a,one}=await setup(t);
 const health=await (await fetch(base+'/health')).json();
 assert.equal(health.fixture,true);
 assert.equal(health.referenceWholeJourneyVersion,2);
 assert.equal(health.referenceVisitEditVersion,1);
 assert.equal(health.providerResponses,'synthetic');
 assert.equal(health.openaiConfigured,false);
 assert.equal(health.mapsConfigured,false);
 const accepted=await one(jobs,form());
 assert.equal(accepted.status,202);
 assert.deepEqual(accepted.body,{requestId:id,status:'running',stage:'planning'});
 const ready=await waitReady(one);
 assert.equal(ready.draftRevision,1);
 assert.equal((await one(jobs,form())).status,200);
 // Approval cannot precede the exact preview being read by the traveler.
 assert.equal((await one(approvePath,approval)).status,409);
 const preview=await one(draftPath);
 assert.equal(preview.status,200);
 assert.equal(preview.cache,'no-store');
 assert.deepEqual(Object.keys(preview.body).sort((a,b)=>a.localeCompare(b)),['bookingExecuted','canApprove','expiresAt','journey','requestId','status','trip']);
 assert.equal(preview.body.trip.id,ready.draftTripId);
 assert.equal(preview.body.canApprove,true);
 assert.deepEqual(preview.body.journey,{...sample.draft.journey,travelers:form().travelers});
 assert.equal(preview.body.bookingExecuted,false);
 // Simulate a lost response: submit once, do not use its body, reconnect.
 const dropped=await fetch(base+approvePath,{method:'POST',
  headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},body:JSON.stringify(approval)});
 assert.equal(dropped.status,201);
 await dropped.body.cancel();
 const status=await one(statusPath);
 assert.deepEqual(status.body,{requestId:id,status:'saved',savedTripId:ready.draftTripId});
 const retry=await one(approvePath,approval);
 assert.deepEqual(retry.body,{status:'itinerary_saved',trip:{id:ready.draftTripId,revision:2},bookingExecuted:false});
 assert.equal((await one(approvePath,{...approval,baseRevision:2})).status,409);
 const list=await one('/me/trips');
 assert.equal(list.body.trips.length,1);
 assert.equal(list.body.trips[0].id,ready.draftTripId);
 assert.equal(list.body.trips[0].revision,2);
 assert.equal(list.body.trips[0].travelers,2);
 const model=await one('/trips/'+ready.draftTripId+'/model');
 assert.deepEqual(model.body,{kind:'private_reference_trip',id:ready.draftTripId,revision:2,journey:preview.body.journey});
 assert.equal((await one(draftPath)).status,404);
 assert.equal(fixture.generationCalls(),1);
 assert.deepEqual(fixture.inspectOwner(a.id),{attempts:1,drafts:0,trips:1});
});

test('real HTTP sessions isolate a reused request id, drafts, save receipts and saved models',async t=>{
 const {fixture,one,two,a,b}=await setup(t);
 await one(jobs,form());
 const ready=await waitReady(one);
 assert.equal((await two(statusPath)).status,404);
 assert.equal((await two(draftPath)).status,404);
 assert.equal((await two(approvePath,approval)).status,404);
 assert.equal((await two('/trips/'+ready.draftTripId+'/model')).status,404);
 await one(draftPath);
 await one(approvePath,approval);
 assert.deepEqual((await two('/me/trips')).body,{trips:[]});
 await two(jobs,{...form(),travelers:{adults:2,children:1}});
 const second=await waitReady(two);
 assert.notEqual(second.draftTripId,ready.draftTripId);
 assert.equal((await two(draftPath)).body.journey.travelers.children,1);
 assert.equal((await one('/trips/'+second.draftTripId+'/model')).status,404);
 assert.deepEqual(fixture.inspectOwner(a.id),{attempts:1,drafts:0,trips:1});
 assert.deepEqual(fixture.inspectOwner(b.id),{attempts:1,drafts:1,trips:0});
 assert.equal(fixture.generationCalls(),2);
});

test('fixture rejects unrelated or incomplete requests without inventing a departure or daily point',async t=>{
 const {fixture,one,a}=await setup(t);
 const inputs=[
  {...form(),origin:undefined},
  {...form(),destination:'غير السيناريو الاصطناعي'},
  {...form(),planning:{basePlace:'عنوان سكن لا يخص الاختبار'}},
  {...form(),fixedAppointments:[{date:sample.input.startDate,title:'موعد',place:'مكان',start:600,duration:30}]},
  {...form(),ownerId:'foreign'}
 ];
 for(const input of inputs)assert.equal((await one(jobs,input)).status,400);
 assert.equal(fixture.generationCalls(),0);
 assert.deepEqual(fixture.inspectOwner(a.id),{attempts:0,drafts:0,trips:0});
 await one(jobs,form());await waitReady(one);
 assert.equal((await one(jobs,{...form(),travelers:{adults:2,children:1}})).status,409);
 assert.equal(fixture.generationCalls(),1);
});

test('expired preview and revoked/non-fixture credentials cannot save or read',async t=>{
 const {fixture,base,one,a,expire}=await setup(t);
 assert.equal((await fetch(base+'/me/trips')).status,401);
 assert.equal((await fetch(base+'/me/trips',{headers:{Authorization:'Bearer '+a.token.slice('rihla-fixture-'.length)}})).status,401);
 assert.equal((await fetch(base+'/me/trips?ownerId=ignored',{headers:{Authorization:'Bearer '+a.token}})).status,404);
 await one(jobs,form());
 const ready=await waitReady(one);
 await one(draftPath);
 expire(Date.parse(ready.expiresAt));
 assert.equal((await one(draftPath)).status,404);
 assert.equal((await one(statusPath)).body.status,'unavailable');
 assert.equal((await one(approvePath,approval)).status,409);
 assert.equal(fixture.inspectOwner(a.id).trips,0);
 assert.equal((await one('/session/logout',{})).status,200);
 assert.equal((await one('/me/trips')).status,401);
 assert.equal((await one(approvePath,approval)).status,401);
});

test('saved reference visit is edited through HTTP without moving the fixed appointment or generating again',async t=>{
 const {fixture,base,a,one,two}=await setup(t);
 const day=sample.draft.journey.referencePlan.days[1];
 const fixed={date:day.date,title:'موعد محمي — اصطناعي',place:day.visits[0].place.name,start:900,duration:60};
 const input={...form(),planning:{zone:day.zone},fixedAppointments:[fixed]};
 assert.equal((await one(jobs,{...input,fixedAppointments:[{...fixed,start:901}]})).status,400);
 assert.equal((await one(jobs,input)).status,202);
 const ready=await waitReady(one);
 await one(draftPath);
 assert.equal((await one(approvePath,approval)).status,201);
 const model='/trips/'+ready.draftTripId+'/model',edit='/trips/'+ready.draftTripId+'/reference-visit-edit';
 const before=(await one(model)).body;
 const previous=before.journey.referencePlan.days[1];
 assert.equal(previous.visits[1].kind,'protected');
 assert.equal(previous.visits[1].start,900);
 const command={baseRevision:before.revision,activityId:previous.visits[0].id,proposedStart:720};
 const preview=await one(edit+'/preview',command);
 assert.equal(preview.status,200);
 assert.equal(preview.cache,'no-store');
 assert.deepEqual(validateAgainst('ReferenceVisitEditCommandProposed',command),[]);
 assert.deepEqual(validateAgainst('ReferenceVisitEditPreviewProposed',preview.body),[]);
 assert.equal(preview.body.impact.nextProtected,true);
 assert.equal(preview.body.impact.openingHoursVerified,false);
 assert.deepEqual((await one(model)).body,before);
 const approve={...command,previewFingerprint:preview.body.previewFingerprint};
 assert.deepEqual(validateAgainst('ReferenceVisitEditApprovalProposed',approve),[]);
 assert.equal((await fetch(base+edit+'/preview',{method:'POST',body:JSON.stringify(command)})).status,401);
 assert.equal((await two(edit+'/preview',command)).status,404);
 assert.equal((await two(edit+'/approve',approve)).status,404);
 assert.equal((await one(edit+'/preview',{...command,tripId:ready.draftTripId})).status,400);
 assert.equal((await one(edit+'/approve',{...approve,previewFingerprint:undefined})).status,400);
 assert.equal((await one(edit+'/preview',{...command,activityId:previous.visits[1].id})).status,422);
 assert.equal((await one(edit+'/preview',{...command,proposedStart:830})).status,422);
 assert.equal((await one(edit+'/approve',{...approve,proposedStart:730})).status,409);
 assert.deepEqual((await one(model)).body,before);
 // Drop the save response as if the browser disconnected. Re-open through
 // the saved-trip list instead of starting or resending the generation.
 const saved=await fetch(base+edit+'/approve',{method:'POST',
  headers:{Authorization:'Bearer '+a.token,'Content-Type':'application/json'},body:JSON.stringify(approve)});
 assert.equal(saved.status,200);
 assert.deepEqual(validateAgainst('ReferenceVisitEditSavedProposed',await saved.clone().json()),[]);
 await saved.body.cancel();
 const list=(await one('/me/trips')).body.trips;
 assert.deepEqual(list.map(({id,revision})=>({id,revision})),[{id:ready.draftTripId,revision:3}]);
 const after=(await one('/trips/'+list[0].id+'/model')).body;
 const expected=structuredClone(before);
 expected.revision=3;
 const changed=expected.journey.referencePlan.days[1];
 changed.visits[0].start=720;
 changed.legs[1].departAt='2026-12-23T12:00:00Z';
 changed.legs[1].arriveAt='2026-12-23T12:20:00Z';
 assert.deepEqual(after,expected);
 assert.equal((await one(edit+'/approve',approve)).status,409);
 assert.deepEqual((await one(model)).body,after);
 assert.deepEqual((await one(statusPath)).body,{requestId:id,status:'saved',savedTripId:ready.draftTripId});
 assert.equal(fixture.generationCalls(),1);
 assert.deepEqual(fixture.inspectOwner(a.id),{attempts:1,drafts:0,trips:1});
 await one('/session/logout',{});
 assert.equal((await one(edit+'/approve',approve)).status,401);
});

test('example visit-edit request and responses match the proposed fixture contract',()=>{
 const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-visit-edit.json',import.meta.url),'utf8'));
 for(const [schema,key] of [['ReferenceVisitEditCommandProposed','previewRequest'],['ReferenceVisitEditPreviewProposed','previewResponse'],
  ['ReferenceVisitEditApprovalProposed','approvalRequest'],['ReferenceVisitEditSavedProposed','approvalResponse']]){
  assert.deepEqual(validateAgainst(schema,example[key]),[]);
 }
});
