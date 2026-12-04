import test from 'node:test';
import assert from 'node:assert/strict';
import {completionOptions} from '../server/activity-replacement.mjs';
import {createItineraryGeneration} from '../server/itinerary-generation.mjs';
import {openStore} from '../server/store.mjs';
const now=Date.parse('2027-01-01T00:00:00Z'),dates=['2027-01-02','2027-01-03'],id='11111111-1111-4111-8111-111111111111';
const card=(id,eligible=dates)=>({id,name:'Visit '+id,place:'Venue '+id,status:'tentative_review_window',planningVisitMinutes:30,planningWindows:Object.fromEntries(eligible.map(d=>[d,{start:'09:30',end:'17:00'}])),sourceReview:{eligibleDates:eligible,excludedDates:[],conflicts:[]},issues:[],fields:[{url:'https://example.org/'+id,field:'venue',value:'Venue '+id}]});
const visit=(id,start,fixed=false)=>({id,title:'Visit '+id,place:'Venue '+id,start,duration:30,earliest:570,latest:1020,fixed});
const day=(date,i,activities)=>({id:'d'+(i+1),date,zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities});
test('completion prefers unused reviewed visits, may transfer a flexible visit without emptying its donor day',()=>{
 const trip={id:'trip',revision:1,routes:[],days:[day(dates[0],0,[visit('a',600),visit('fixed',720,true)]),day(dates[1],1,[])]};
 const records=[card('a'),card('fixed'),card('unused',[dates[1]]),card('wrong',[dates[0]]),{...card('pending'),status:'pending'},card('fixed-session')];
 const before=structuredClone(trip),r=completionOptions(trip,'d2',records,{}, {now,fixedCandidateIds:['fixed-session']});
 assert.deepEqual(r.options.map(x=>[x.candidateId,x.kind]),[['unused','insert'],['a','move']]);
 assert.deepEqual(trip,before);assert.equal(r.saved,false);assert.equal(r.routeRequests,0);
 const moved=r.options[1].proposal.next;
 assert.deepEqual(moved.days[0].activities,[before.days[0].activities[1]]);
 assert.equal(moved.days[1].activities[0].id,'a');assert.deepEqual(r.options[1].proposal.affected,['d1','d2']);
 const single=structuredClone(trip);single.days[0].activities=[visit('a',600)];
 assert.equal(completionOptions(single,'d2',[card('a')],{}, {now}).options.length,0);
 assert.equal(completionOptions(trip,'d2',records,{maxDailyActivities:0},{now}).options.length,0);
});
test('generation completion restores an emptied day with explicit preview and acceptance, then route review',async()=>{
 const store=openStore(':memory:');let calls=0,researchCalls=0;
 const raw={requestId:id,destination:'Synthetic City',startDate:dates[0],endDate:dates[1],planning:{basePlace:'Base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},consent:true};
 try{
  const g=createItineraryGeneration({store,clock:()=>now,researcher:async()=>{researchCalls++;return {activities:[card('a',[dates[0]]),card('b',[dates[1]])],preview:{trip:{days:[]}}}},route:async()=>{calls++;return {status:'provider_response',source:'Google Maps',durationMinutes:5}}});
  const first=await g.generate(raw);
  assert.equal(first.coverage.daysWithActivities,2);
  const removed=g.editPreview(id,{kind:'remove',baseRevision:1,activityId:'b'});
  const empty=g.editAccept(id,{editId:removed.editId,baseRevision:1});
  assert.equal(empty.coverage.daysWithActivities,1);assert.equal(empty.routeReviewAvailable,false);
  const list=g.editPreview(id,{kind:'completion-options',baseRevision:2,dayId:'d2'});
  assert.equal(list.status,'completion_options');assert.deepEqual(list.options.map(x=>x.candidateId),['b']);
  const preview=g.editPreview(id,{kind:'complete-day',baseRevision:2,dayId:'d2',candidateId:'b'});
  assert.equal(preview.status,'completion_preview');assert.deepEqual(g.read(id).trip,empty.trip);
  const completed=g.editAccept(id,{editId:preview.editId,baseRevision:2});
  assert.equal(completed.coverage.daysWithActivities,2);assert.equal(completed.routeReviewAvailable,true);assert.deepEqual(completed.trip.days[0],first.trip.days[0]);
  assert.equal(calls,0);assert.equal(researchCalls,1);assert.equal(store.list().length,0);
  assert.throws(()=>g.editAccept(id,{editId:preview.editId,baseRevision:2}),{code:'GENERATION_EDIT_STALE'});
  const s=g.template(id);delete s.canApprove;for(const d of s.days)for(const x of d.stops){x.placeId=x.label.replace(/ /g,'-');x.confirmed=true}
  const review=await g.review(id,s);assert.equal(review.canApprove,true);
  assert.equal(g.approve(id,{reviewId:review.reviewId,acceptTentativeActivities:true}).bookingExecuted,false);assert.equal(store.list().length,1);
 }finally{store.close()}
});
