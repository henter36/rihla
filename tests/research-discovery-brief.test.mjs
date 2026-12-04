import test from 'node:test';
import assert from 'node:assert/strict';
import {discoveryBrief} from '../server/research-discovery-brief.mjs';
import {newJourneyState,runJourney,JOURNEY_BUDGET} from '../server/research-journey.mjs';
const input={destination:'Synthetic City',startDate:'2027-01-01',endDate:'2027-01-03',activityPreferences:{interests:['family','workshops'],deprioritize:['markets'],childAges:[3],requireAgeEvidence:true}};
test('actual dates and preference-weighted experience tracks, without implied opening hours',()=>{
 const r=discoveryBrief(input);
 assert.deepEqual(r.dateTargets,[{date:'2027-01-01',weekday:'Friday'},{date:'2027-01-02',weekday:'Saturday'},{date:'2027-01-03',weekday:'Sunday'}]);
 assert.equal(r.searchTracks[0].id,'hands_on');
 assert.equal(r.searchTracks.at(-1).id,'local_food_markets');
 assert.ok(r.searchTracks.some(t=>t.id==='heritage_transport'));
 assert.deepEqual(r.childrenAges,[3]);assert.equal(r.requireAgeEvidence,true);
 assert.equal(r.semantics,'search_targets_not_verified_availability');
 assert.ok(r.dateTargets.every(d=>!Object.hasOwn(d,'open')));
});
test('supplement uses only dates in the trip and directs attention toward less represented experiences',()=>{
 const cards=Array.from({length:5},(_,i)=>({id:'x'+i,name:'Local market '+i,place:'Venue '+i}));
 const r=discoveryBrief({...input,activityPreferences:{}},{uncoveredDates:['2027-01-02','2027-01-05','2027-01-02'],cards});
 assert.deepEqual(r.dateTargets,[{date:'2027-01-02',weekday:'Saturday'}]);
 assert.equal(r.searchTracks.find(t=>t.id==='local_food_markets').observedHints,5);
 assert.equal(r.searchTracks.at(-1).id,'local_food_markets');
});
test('existing journey budgets unchanged; discovery and supplement receive targeted brief, review does not',async()=>{
 const state=newJourneyState(input,['example.org']),calls=[];
 const cards=[{id:'a',name:'Local market',place:'Venue A'}];
 const services={
  validate:x=>x,
  discover:async(body,{profile})=>{calls.push({body,profile});return {status:'research_candidate'}},
  extract:async()=>({cards}),
  enrich:async(i,r,o)=>{await o.discoverer(i,{profile:'review'});return {cards:r.cards,errors:[]}},
  inspect:async()=>({pages:[],sourceRequests:0}),
  reconcile:()=>({discovery:{required:true},activities:[]}),
  supplement:async(s,i,o)=>{await o.discoverer({...s.input,uncoveredDates:['2027-01-03']},{profile:'supplement'});return {supplementalCandidates:[{id:'b',name:'Miniature train',place:'Venue B'}]}}
 };
 await runJourney(state,{services,save:()=>{}});
 assert.equal(calls.length,JOURNEY_BUDGET.providerRequests);
 assert.equal(calls[0].body.discoveryBrief.dateTargets.length,3);
 assert.equal(calls[1].body.discoveryBrief,undefined);
 assert.deepEqual(calls[2].body.discoveryBrief.dateTargets,[{date:'2027-01-03',weekday:'Sunday'}]);
 assert.equal(calls[2].body.discoveryBrief.searchTracks.find(t=>t.id==='local_food_markets').observedHints,1);
 assert.equal(calls[3].body.discoveryBrief,undefined);
 await runJourney(state,{services,save:()=>{}});assert.equal(calls.length,4);
});
