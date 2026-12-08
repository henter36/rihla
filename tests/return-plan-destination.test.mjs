import test from 'node:test';
import assert from 'node:assert/strict';
import {returnDestination} from '../server/return-plan-destination.mjs';
import {assertSchema} from './contract-response-check.mjs';
const flight={airport:'IST',zone:'Europe/Istanbul',terminal:'T1',evidence:'linked_user_confirmed'};
const resolved={airport:'IST',zone:'Europe/Istanbul',terminal:'T1',placeId:'fixture-airport-t1',label:'Synthetic Airport T1'};
test('flight return targets the exact airport and terminal, not home or first search result',()=>{
 const choice={kind:'home_base'},homeBase={city:'Riyadh'};
 const p=returnDestination({flight,choice,homeBase,resolved});
 assert.deepEqual(p,{label:'Synthetic Airport T1',source:'linked_flight',placeId:'fixture-airport-t1'});
 assertSchema('ReturnPlanPoint',p);
 for(const changed of [{airport:'SAW'},{zone:'Europe/Madrid'},{terminal:'T2'},{placeId:'bad id'}]){
  assert.equal(returnDestination({flight,resolved:{...resolved,...changed}}).placeId,null);
 }
 assert.equal(returnDestination({flight,resolved:null}).placeId,null);
 assert.equal(returnDestination({flight,resolved:undefined}).placeId,null);
 assert.equal(returnDestination({flight:{...flight,evidence:'details_missing'},resolved}),null);
 assert.equal(returnDestination({flight:{...flight,evidence:'traveler_reported'},resolved}).source,'traveler_reported_flight');
});
test('ground return uses the saved city and country without inventing a precise home address',()=>{
 const homeBase={city:'Riyadh',country:'Saudi Arabia',airport:'RUH'};
 assert.deepEqual(returnDestination({homeBase}),{label:'Riyadh، Saudi Arabia',source:'home_base',placeId:null});
 const resolved={city:'Riyadh',country:'Saudi Arabia',placeId:'fixture-city',label:'Synthetic city'};
 assert.equal(returnDestination({homeBase,resolved}).placeId,'fixture-city');
 assert.equal(returnDestination({homeBase,resolved:{...resolved,country:'Other'}}).placeId,null);
 assert.equal(returnDestination(),null);
 assert.equal(returnDestination({homeBase:null,resolved}),null);
});
test('explicit selected destination requires the exact server-resolved place identity',()=>{
 const choice={kind:'selected_place',placeId:'fixture-destination'};
 assert.equal(returnDestination({choice,resolved:null}),null);
 assert.equal(returnDestination({choice,resolved:undefined}),null);
 assert.equal(returnDestination({choice:null,resolved:{placeId:'fixture-destination',label:'Selected'}}),null);
 assert.equal(returnDestination({choice,resolved:{placeId:'other',label:'Other'}}),null);
 assert.deepEqual(returnDestination({choice,resolved:{placeId:'fixture-destination',label:'Selected'}}),{label:'Selected',source:'selected_place',placeId:'fixture-destination'});
});
