import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceFormContext} from '../server/reference-form-context.mjs';

const now=Date.parse('2026-12-11T10:00:00Z');
const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'Fixture destination',
 destinationCity:'Fixture city',destinationCountry:'Fixture country',travelers:{adults:2,children:1},
 startDate:'2026-12-22',endDate:'2026-12-24',consent:true,
 planning:{basePlace:'Fixture lodging',zone:'Europe/Madrid',mode:'transit',start:540,end:1140},
 activityPreferences:{interests:['culture'],maxDailyActivities:3},
 fixedAppointments:[{date:'2026-12-23',title:'Fixture fixed visit',place:'Fixture venue',start:840,duration:60}]};

test('reference planning context keeps the complete requested windows, places, party and preferences',()=>{
 const c=referenceFormContext(raw,{now});
 assert.equal(c.requestId,raw.requestId);
 assert.equal(c.tripDays,3);
 assert.equal(c.modelInput.destination,raw.destination);
 assert.deepEqual(c.modelInput.travelers,raw.travelers);
 assert.deepEqual(c.modelInput.days, ['22','23','24'].map(d=>({date:'2026-12-'+d,
  zone:'Europe/Madrid',start:540,end:1140,startPlace:'Fixture lodging',endPlace:'Fixture lodging',mode:'transit'})));
 assert.deepEqual(c.modelInput.activityPreferences.interests,['culture']);
 assert.equal(c.modelInput.activityPreferences.maxDailyActivities,3);
 assert.equal(c.modelInput.destinationCity,raw.destinationCity);
 assert.equal(c.modelInput.destinationCountry,raw.destinationCountry);
 assert.deepEqual(c.ownedAppointments,[{id:'user-fixed-1',date:'2026-12-23',zone:'Europe/Madrid',
  title:'Fixture fixed visit',place:'Fixture venue',start:840,durationMinutes:60}]);
 assert.ok(!JSON.stringify(c.modelInput).includes(raw.requestId));
 assert.ok(!JSON.stringify(c.modelInput).includes('Fixture fixed visit'));
 assert.equal(Object.hasOwn(c.modelInput,'consent'),false);
 assert.deepEqual(raw.travelers,{adults:2,children:1});
});
test('missing metadata stays unknown and no appointment is invented',()=>{
 const input=structuredClone(raw);
 delete input.travelers;delete input.destinationCity;delete input.destinationCountry;
 delete input.activityPreferences;delete input.fixedAppointments;
 const result=referenceFormContext(input,{now});
 assert.equal(result.modelInput.travelers,null);
 assert.equal(result.modelInput.destinationCountry,null);
 assert.equal(result.modelInput.destinationCity,null);
 assert.equal(result.modelInput.activityPreferences,null);
 assert.deepEqual(result.ownedAppointments,[]);
});
test('reference context honors current form validation and consent',()=>{
 for(const input of [{...raw,consent:false},{...raw,secret:'not allowed'},
  {...raw,planning:{...raw.planning,start:1200,end:1140}},
  {...raw,fixedAppointments:[...raw.fixedAppointments,...raw.fixedAppointments]}]){
  assert.throws(()=>referenceFormContext(input,{now}));
 }
});
