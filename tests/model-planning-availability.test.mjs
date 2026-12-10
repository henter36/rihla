import test from 'node:test';
import assert from 'node:assert/strict';
import {generationReserves,normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {modelPlanningAvailability} from '../server/model-planning-availability.mjs';
import {journeyPolicyFingerprint} from '../server/generation-journey-policy.mjs';
import {structuredDiscoveryIdentity} from '../server/research-model-first-definition.mjs';
const day=(date,activities=[])=>({date,start:540,end:1080,startPlace:'Secret hotel',endPlace:'Secret hotel',activities});
const fixed=(start,duration)=>({id:'secret-id',title:'Private meeting',place:'Secret venue',start,duration,fixed:true});
test('model sees only available local intervals, respecting existing reserves',()=>{
 const days=[day('2027-01-04',[fixed(660,30),fixed(720,60)]),day('2027-01-05'),day('2027-01-06',[fixed(540,540)])];
 const actual=modelPlanningAvailability({days,preferences:{minGapMinutes:60}});
 assert.deepEqual(actual,[{date:'2027-01-04',intervals:[{start:870,end:1050}]},{date:'2027-01-05',intervals:[{start:570,end:1050}]},{date:'2027-01-06',intervals:[]}]);
 assert.doesNotMatch(JSON.stringify(actual),/Secret|Private|secret-id/);
});
test('V3 availability participates in recovery identity; V2 and legacy remain unchanged',()=>{
 const base={input:{destination:'City'},hosts:['agenda.example.org'],researchStrategy:'model_first',modelFirstModel:'fixture',modelFirstDefinition:structuredDiscoveryIdentity(3)};
 const modelAvailability=modelPlanningAvailability({days:[day('2027-01-04')]});
 const first=journeyPolicyFingerprint({...base,modelAvailability});
 const changed=modelPlanningAvailability({days:[day('2027-01-04',[fixed(660,30)])]});
 assert.notEqual(first,journeyPolicyFingerprint({...base,modelAvailability:changed}));
 assert.equal(first,journeyPolicyFingerprint({...base,modelAvailability:structuredClone(modelAvailability)}));
 assert.throws(()=>journeyPolicyFingerprint({...base,modelFirstDefinition:structuredDiscoveryIdentity(2),modelAvailability}),{code:'STAGE_REQUIRES_REVIEW'});
});

test('model free intervals and allocator use the same reserve policy at each boundary',()=>{
 const date='2027-01-04';
 for(const minGapMinutes of [0,30,60]){
  const input=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:'City',startDate:date,endDate:date,planning:{basePlace:'Private base',zone:'Europe/Madrid',mode:'walk',start:540,end:1080},fixedAppointments:[{date,title:'Fixed appointment',place:'Private venue',start:840,duration:30}],activityPreferences:{minGapMinutes},consent:true},{now:Date.parse('2027-01-01')});
  const {reserve,rest,gap}=generationReserves(input.preferences);
  assert.equal(gap,reserve+rest);
  const [{intervals}]=modelPlanningAvailability(input);
  assert.deepEqual(intervals,[{start:540+reserve,end:840-gap},{start:870+gap,end:1080-reserve}]);
  const card={id:'a',name:'Museum',place:'Museum',status:'tentative_review_window',planningVisitMinutes:60,planningWindows:{[date]:{start:'09:00',end:'18:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[],fields:[]};
  for(const interval of intervals){
   const start=interval.end-60;
   const draft=assembleItinerary(input,{activities:[card]},{modelScheduleHints:new Map([['a',{date,start}]])});
   assert.equal(draft.trip.days[0].activities.find(a=>a.id==='a').start,start);
   assert.equal(draft.trip.days[0].activities.find(a=>a.fixed).start,840);
  }
 }
});
