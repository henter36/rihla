import test from 'node:test';
import assert from 'node:assert/strict';
import {openOwnedStore} from '../server/owned-store.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),clock=()=>now,date='2027-01-02',tomorrow='2027-01-03';
const requestId='11111111-1111-4111-8111-111111111111';
const raw={requestId,destination:'City',startDate:date,endDate:tomorrow,planning:{basePlace:'Private lodging',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Private booking',place:'Private venue',start:840,duration:30}],consent:true};
const card={id:'a',name:'Museum',place:'Public venue',status:'tentative_review_window',planningVisitMinutes:60,planningWindows:{[date]:{start:'10:00',end:'16:00'},[tomorrow]:{start:'10:00',end:'16:00'}},sourceReview:{eligibleDates:[date,tomorrow],excludedDates:[],conflicts:[]},issues:[],fields:[]};
const request={baseRevision:1,request:'انقل المتحف إلى الغد'};
const move={kind:'move',baseRevision:1,activityId:'a',dayId:'d2',start:660};
async function fixture(t,proposer,adaptationProposer){
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});
 t.after(()=>store.close());
 const generation=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>({activities:[card]}),modelEditProposer:proposer,modelAdaptationProposer:adaptationProposer});
 await generation.generate(raw);
 return {store,generation};
}
test('synthetic model edit previews then explicitly accepts a local revision and restores it',async t=>{
 const {store,generation:g}=await fixture(t,async context=>{
  assert.equal(context.request,request.request);assert.equal(context.baseRevision,1);
  const text=JSON.stringify(context);
  assert.doesNotMatch(text,/Private lodging|Private booking|Private venue|user-fixed-1/);
  const activity=context.days.flatMap(d=>d.activities).find(a=>a.id==='a');
  assert.deepEqual(activity.windows,card.planningWindows);
  return move;
 });
 const first=g.read(requestId),p=await g.modelEditPreview(requestId,request);
 assert.equal(p.status,'edit_preview');assert.equal(p.saved,false);assert.equal(p.canApprove,false);
 assert.equal(g.read(requestId).trip.revision,1);
 assert.deepEqual(p.proposal.next.days[0].activities.find(a=>a.fixed),first.trip.days[0].activities.find(a=>a.fixed));
 const changed=g.editAccept(requestId,{baseRevision:1,editId:p.editId});
 assert.equal(changed.trip.revision,2);
 assert.equal(changed.trip.days[1].activities.find(a=>a.id==='a').start,660);
 assert.equal(store.readGenerationDraft(requestId).snapshot.trip.revision,2);
 assert.equal(changed.canApprove,false);
 assert.throws(()=>g.editAccept(requestId,{baseRevision:1,editId:p.editId}),{code:'GENERATION_EDIT_STALE'});
});
test('model cannot fabricate an addition, touch a protected appointment or claim approval',async t=>{
 let answer;
 const {generation:g}=await fixture(t,async()=>answer);
 for(const [value,code] of [[{kind:'remove',baseRevision:1,activityId:'user-fixed-1'},'EDIT_PROTECTED_ACTIVITY'],[{...move,activityId:'unknown'},'EDIT_ACTIVITY_NOT_FOUND'],[{kind:'add',baseRevision:1,dayId:'d2',title:'Fake'},'MODEL_EDIT_OPERATION_INVALID'],[{...move,approved:true},'MODEL_EDIT_OPERATION_INVALID']]){
  answer=value;await assert.rejects(g.modelEditPreview(requestId,request),{code});
 }
 answer={kind:'needs_input',baseRevision:1};
 assert.deepEqual(await g.modelEditPreview(requestId,request),{status:'model_edit_needs_input',baseRevision:1,saved:false,canApprove:false});
 assert.equal(g.read(requestId).trip.revision,1);
});
test('in-flight model answer cannot overwrite a newer manual preview or accepted revision',async t=>{
 let release;const wait=new Promise(r=>{release=r});
 const {generation:g}=await fixture(t,async()=>{await wait;return move});
 const pending=g.modelEditPreview(requestId,request);
 await assert.rejects(g.modelEditPreview(requestId,request),{code:'GENERATION_BUSY'});
 const newer=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'a'});
 release();await assert.rejects(pending,{code:'GENERATION_EDIT_STALE'});
 assert.equal(g.editAccept(requestId,{baseRevision:1,editId:newer.editId}).trip.revision,2);
 await assert.rejects(g.modelEditPreview(requestId,request),{code:'GENERATION_EDIT_STALE'});
});

function disruption(trip){
 const day=trip.days.find(d=>d.activities.some(a=>a.id==='a')),a=day.activities.find(a=>a.id==='a');
 return {tripId:trip.id,baseRevision:trip.revision,signals:[{id:'closure',kind:'closure',severity:'severe',scope:'activity',activityId:a.id,place:a.place,date:day.date,start:a.start,end:a.start+a.duration,source:'Synthetic report',basis:'Reported closure',checkedAt:new Date(now).toISOString(),validUntil:new Date(now+3600000).toISOString()}],exposure:[]};
}
test('disruption advisory uses existing private preview but cannot be accepted from an unverified report',async t=>{
 const {store,generation:g}=await fixture(t,undefined,async context=>{
  assert.doesNotMatch(JSON.stringify(context),/Private|user-fixed-1/);
  const row=context.activities[0],alt=row.alternatives.find(a=>a.dayId==='d1');
  assert.ok(alt);
  return {kind:'move',baseRevision:context.baseRevision,activityId:row.activityId,dayId:alt.dayId,start:alt.start};
 });
 const before=g.read(requestId),p=await g.modelAdaptationPreview(requestId,disruption(before.trip));
 assert.equal(p.status,'model_adaptation_advisory');
 assert.equal(p.preview.status,'edit_preview');assert.equal(p.acceptanceAvailable,false);
 assert.equal(p.preview.editId,undefined);assert.equal(p.saved,false);
 assert.equal(p.requiresSourceAndWeatherRecheck,true);assert.equal(p.requiresRouteRecheck,true);
 assert.deepEqual(p.preview.proposal.next.days[0].activities.find(a=>a.fixed),before.trip.days[0].activities.find(a=>a.fixed));
 assert.deepEqual(g.read(requestId).trip,before.trip);
 assert.equal(store.readGenerationDraft(requestId).snapshot.trip.revision,1);
 assert.throws(()=>g.editAccept(requestId,{baseRevision:1,editId:'22222222-2222-4222-8222-222222222222'}),{code:'GENERATION_EDIT_STALE'});
});
test('late disruption advisory cannot overwrite a manually accepted edit',async t=>{
 let release;const wait=new Promise(r=>{release=r});
 const {generation:g}=await fixture(t,undefined,async context=>{
  await wait;const row=context.activities[0],alt=row.alternatives[0];
  return {kind:'move',baseRevision:context.baseRevision,activityId:row.activityId,dayId:alt.dayId,start:alt.start};
 });
 const pending=g.modelAdaptationPreview(requestId,disruption(g.read(requestId).trip));
 const edit=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'a'});
 g.editAccept(requestId,{baseRevision:1,editId:edit.editId});
 release();await assert.rejects(pending,{code:'GENERATION_EDIT_STALE'});
 assert.equal(g.read(requestId).trip.revision,2);
});
