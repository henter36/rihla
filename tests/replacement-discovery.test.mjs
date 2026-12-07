import test from 'node:test';
import assert from 'node:assert/strict';
import {replacementSearchTarget,runFocusedReplacementResearch} from '../server/replacement-discovery.mjs';
const date='2027-01-02',now=Date.parse('2027-01-01T00:00:00Z');
const activity=(id,title,place,start,extra={})=>({id,title,place,start,duration:30,...extra});
const trip={id:'trip',revision:1,days:[{id:'day',date,zone:'Europe/Madrid',mode:'walk',start:540,end:1080,startPlace:'Private lodging',endPlace:'Private lodging',activities:[activity('public','Public museum','Public square',600),activity('old','Old park','Old venue',720),activity('fixed','Private booking','Private address',900,{fixed:true,bookingKey:'secret'})]}]};
const records=[{id:'public',name:'Public museum',place:'Public square'},{id:'old',name:'Old park',place:'Old venue'},{id:'replacement-1',name:'Existing market',place:'Existing square'}];
const discoveryInput={destination:'City',startDate:'2027-01-01',endDate:'2027-01-07',preferences:'Local experiences',planning:{basePlace:'Private lodging'}};
const target=replacementSearchTarget({trip,dayId:'day',activityId:'old',records,discoveryInput,now});
test('focused search uses one date and only public anchors; fixed bookings stay private',()=>{
 assert.equal(target.input.startDate,date);assert.equal(target.input.endDate,date);
 assert.deepEqual(target.gap,{date,earliest:'11:15',latest:'14:15',availableMinutes:180,preferredVisitMinutes:30,publicAnchors:[{name:'Public museum',place:'Public square'}]});
 assert.ok(!JSON.stringify(target).includes('Private'));assert.ok(!JSON.stringify(target).includes('secret'));
 assert.equal(replacementSearchTarget({trip,dayId:'day',activityId:'fixed',records,discoveryInput,now}),null);
 assert.equal(replacementSearchTarget({trip,dayId:'day',activityId:'old',records,discoveryInput,now:Date.parse('2027-01-03T00:00:00Z')}),null);
});
test('focused discovery deduplicates identities and uses existing review and direct inspection before returning records',async()=>{
 const calls=[],before=JSON.stringify(trip),fresh={id:'activity-1',name:'New workshop',place:'New studio'};
 const result=await runFocusedReplacementResearch({target,records,hosts:new Set(['agenda.example.org']),clock:()=>now},{
  discoverer:async(body,opts)=>{calls.push(opts.profile);assert.equal(body.startDate,date);assert.deepEqual(body.uncoveredDates,[date]);assert.equal(body.replacementGap.earliest,'11:15');assert.ok(!JSON.stringify(body).includes('Private'));return {text:'synthetic'}},
  extract:async(input,opts)=>{assert.equal(opts.localOnly,true);assert.equal(input.endDate,date);return {cards:[{id:'x',name:' existing MARKET ',place:'Existing square'},fresh]}},
  enrich:async(input,baseline,opts)=>{assert.equal(opts.allowSupplement,false);assert.deepEqual(baseline.cards,[{...fresh,id:'replacement-2'}]);calls.push('review');return {cards:baseline.cards,errors:[]}},
  inspect:async(saved,opts)=>{calls.push('inspect');assert.equal(opts.maxPages,4);assert.ok(opts.hosts.has('agenda.example.org'));return {pages:[],sourceRequests:1}},
  reconcile:saved=>({activities:[{...saved.result.cards[0],status:'pending'},{id:'invented',name:'Invented',place:'Unknown'}]})
 });
 assert.deepEqual(calls,['supplement','review','inspect']);assert.equal(result.providerRequests,2);assert.equal(result.sourceRequests,1);assert.equal(result.records.length,1);assert.equal(result.records[0].status,'pending');assert.equal(result.availabilityConfirmed,false);assert.equal(result.canApprove,false);assert.equal(JSON.stringify(trip),before);
});
test('empty and failed review do not silently launch another search or promote raw cards',async()=>{
 const request={target,records,hosts:new Set(['agenda.example.org'])};
 const empty=await runFocusedReplacementResearch(request,{discoverer:async()=>({}),extract:async()=>({cards:[]})});
 assert.equal(empty.providerRequests,1);assert.deepEqual(empty.records,[]);
 const failed=await runFocusedReplacementResearch(request,{discoverer:async()=>({}),extract:async()=>({cards:[{id:'a',name:'New',place:'New place'}]}),enrich:async()=>({errors:[{code:'FAILED'}]})});
 assert.equal(failed.providerRequests,2);assert.equal(failed.reason,'FOCUSED_REVIEW_FAILED');assert.deepEqual(failed.records,[]);
});
