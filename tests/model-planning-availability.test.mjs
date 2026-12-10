import test from 'node:test';
import assert from 'node:assert/strict';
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
