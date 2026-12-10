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
async function fixture(t,proposer,records=[card],research){
 const store=openOwnedStore(':memory:',{ownerId:'owner_A',clock});
 t.after(()=>store.close());
 const generation=createItineraryGeneration({store,clock,durableDrafts:true,researcher:async()=>({activities:records,verificationContext:{destination:'City',hosts:new Set(['example.org']),inspection:{pages:[]}}}),modelEditProposer:proposer,modelEditResearch:research});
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

test('model can restore a previously removed reviewed visit using its stable candidate ID',async t=>{
 const answer={kind:'complete-day',baseRevision:2,dayId:'d2',candidateId:'a'};
 const {store,generation:g}=await fixture(t,async context=>{
  assert.deepEqual(context.candidates,[{candidateId:'a',title:'Museum',duration:60,windows:card.planningWindows}]);
  return answer;
 });
 const removed=g.editPreview(requestId,{kind:'remove',baseRevision:1,activityId:'a'});
 g.editAccept(requestId,{baseRevision:1,editId:removed.editId});
 const request={baseRevision:2,request:'أعد إضافة المتحف غدًا'};
 const p=await g.modelEditPreview(requestId,request);
 assert.equal(p.status,'completion_preview');assert.equal(p.saved,false);
 assert.equal(g.read(requestId).trip.revision,2);
 const result=g.editAccept(requestId,{baseRevision:2,editId:p.editId});
 const added=result.trip.days[1].activities.find(a=>a.id==='a');
 assert.equal(added.title,'Museum');assert.equal(added.place,'Public venue');assert.equal(added.duration,60);
 assert.equal(added.provenance,undefined);assert.equal(result.canApprove,false);
 assert.equal(store.readGenerationDraft(requestId).snapshot.trip.revision,3);
});
test('model completion cannot invent a candidate or move an already scheduled candidate implicitly',async t=>{
 let candidateId='unknown';
 const {generation:g}=await fixture(t,async context=>{
  assert.deepEqual(context.candidates,[]);
  return {kind:'complete-day',baseRevision:1,dayId:'d2',candidateId};
 });
 await assert.rejects(g.modelEditPreview(requestId,request),{code:'EDIT_COMPLETION_UNAVAILABLE'});
 candidateId='a';await assert.rejects(g.modelEditPreview(requestId,request),{code:'EDIT_COMPLETION_UNAVAILABLE'});
 assert.equal(g.read(requestId).trip.revision,1);
});

test('targeted addition search checkpoints evidence once without rewriting or approving the itinerary',async t=>{
 let calls=0;
 const search={kind:'discover-addition',baseRevision:1,dayId:'d1',gapStart:570,searchGoal:'Public garden'};
 const fresh={...card,id:'garden',name:'Garden',place:'Public garden'};
 const {store,generation:g}=await fixture(t,async context=>{
  assert.ok(context.availability[0].intervals.some(x=>x.start===570));
  return search;
 },[],async({target,hosts,fetcher,env})=>{
  calls++;
  assert.equal(target.input.startDate,date);assert.equal(target.input.endDate,date);
  assert.equal(target.gap.earliest,'09:30');assert.equal(target.gap.latest,'13:15');
  assert.equal(target.gap.searchGoal,'Public garden');
  assert.doesNotMatch(JSON.stringify(target),/Private lodging|Private booking|Private venue/);
  assert.deepEqual(env,{});await assert.rejects(fetcher('https://example.org'),/MODEL_EDIT_FIXTURE_NETWORK_DISABLED/);
  return {status:'focused_replacement_reviewed',records:[fresh],verificationContext:{destination:'City',hosts,inspection:{pages:[]}}};
 });
 const before=g.read(requestId);
 const p=await g.modelEditPreview(requestId,{baseRevision:1,request:'أضف حديقة'});
 assert.equal(p.status,'model_edit_search_review');assert.equal(p.saved,false);assert.equal(p.canApprove,false);
 assert.deepEqual(p.options.map(x=>x.candidateId),['garden']);
 assert.deepEqual(g.read(requestId).trip,before.trip);
 assert.equal(store.readGenerationDraft(requestId).snapshot.records[0].id,'garden');
 const repeated=await g.modelEditPreview(requestId,{baseRevision:1,request:'أضف حديقة'});
 assert.deepEqual(repeated,p);assert.equal(repeated.searchGoalMatchConfirmed,false);
 assert.equal(calls,1);
});
test('focused addition cannot run without explicit fixture service or a real free interval',async t=>{
 let calls=0,answer={kind:'discover-addition',baseRevision:1,dayId:'d1',gapStart:840,searchGoal:'Garden'};
 const {generation:g}=await fixture(t,async()=>answer,[],async()=>{calls++});
 await assert.rejects(g.modelEditPreview(requestId,request),{code:'MODEL_EDIT_SEARCH_UNAVAILABLE'});
 answer={...answer,gapStart:570,extra:true};
 await assert.rejects(g.modelEditPreview(requestId,request),{code:'MODEL_EDIT_OPERATION_INVALID'});
 assert.equal(calls,0);
});
