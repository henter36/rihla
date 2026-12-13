import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
const minimal={requestId:'11111111-1111-4111-8111-111111111111',origin:'الرياض',destination:'إسبانيا',
 startDate:'2026-12-22',endDate:'2026-12-28',travelers:{adults:2,children:1},consent:true};
test('whole-trip input needs only origin, destination, dates and party with consent',()=>{
 const result=referenceWholeInput(minimal);
 assert.equal(result.tripDays,7);
 assert.equal(result.modelInput.origin,'الرياض');
 assert.equal(result.modelInput.destination,'إسبانيا');
 assert.deepEqual(result.modelInput.travelers,minimal.travelers);
 assert.deepEqual(result.modelInput.planning,{basePlace:null,zone:null,mobility:null,
  visitWindow:{start:540,end:1200,startBasis:'default',endBasis:'default'}});
 assert.equal(result.modelInput.activityPreferences,null);
 assert.deepEqual(result.ownedAppointments,[]);
 assert.equal(Object.hasOwn(result.modelInput,'requestId'),false);
 assert.equal(Object.hasOwn(result.modelInput,'consent'),false);
 assert.equal(Object.hasOwn(minimal,'planning'),false);
});
test('explicit lodging, preferences, hours and fixed appointment retain their provenance',()=>{
 const result=referenceWholeInput({...minimal,originCountry:'السعودية',destination:'مدريد وغرناطة',
  planning:{basePlace:' Synthetic lodging ',zone:'Europe/Madrid',end:1140,mobility:{kind:'prefer',modes:['rail','walk']}},
  activityPreferences:{interests:['culture']},
  fixedAppointments:[{date:'2026-12-23',title:'Synthetic appointment',place:'Synthetic place',start:480,duration:30}]});
 assert.equal(result.modelInput.planning.basePlace,'Synthetic lodging');
 assert.equal(result.modelInput.planning.zone,'Europe/Madrid');
 assert.deepEqual(result.modelInput.planning.mobility,{kind:'prefer',modes:['rail','walk']});
 assert.deepEqual(result.modelInput.planning.visitWindow,{start:540,end:1140,startBasis:'default',endBasis:'traveler'});
 assert.deepEqual(result.modelInput.activityPreferences.interests,['culture']);
 assert.deepEqual(result.ownedAppointments,[{id:'user-fixed-1',date:'2026-12-23',zone:'Europe/Madrid',
  title:'Synthetic appointment',place:'Synthetic place',start:480,durationMinutes:30}]);
 assert.equal(JSON.stringify(result.modelInput).includes('Synthetic appointment'),false);
});
test('unresolved appointment timezone remains unknown rather than using origin zone',()=>{
 const result=referenceWholeInput({...minimal,fixedAppointments:[
  {date:'2026-12-24',title:'Synthetic appointment',place:'Synthetic venue',start:900,duration:45}]});
 assert.equal(result.ownedAppointments[0].zone,null);
 assert.equal(result.modelInput.planning.zone,null);
});
test('whole-trip input refuses invalid data without adding requirements for optional details',()=>{
 for(const value of [{...minimal,origin:''},{...minimal,consent:false},{...minimal,travelers:null},
  {...minimal,endDate:'2026-12-21'},{...minimal,endDate:'2027-01-05'},
  {...minimal,secret:'not allowed'},{...minimal,planning:{zone:'not-a-timezone'}},
  {...minimal,planning:{basePlace:''}},{...minimal,planning:{start:null}},
  {...minimal,planning:{start:1200,end:1100}},{...minimal,planning:{mobility:{kind:'require',modes:['rail','rail']}}},
  {...minimal,fixedAppointments:[{date:'2026-12-29',title:'a',place:'b',start:500,duration:30}]}]){
  assert.throws(()=>referenceWholeInput(value));
 }
 assert.doesNotThrow(()=>referenceWholeInput({...minimal,planning:{}}));
});
