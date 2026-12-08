import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertSchema} from './contract-response-check.mjs';
const example=name=>JSON.parse(readFileSync(new URL('../contracts/examples/proposed/'+name+'.json',import.meta.url),'utf8'));
test('proposed return plan examples match their contract without mutation or invented departure',()=>{
 for(const name of ['return-plan-preview','return-plan-needs-departure','return-plan-ground']){
  const value=example(name);assertSchema('ReturnPlanPreview',value);
  assert.equal(value.saved,false);assert.equal(value.bookingExecuted,false);assert.equal(value.providerMutation,false);
 }
 const ready=example('return-plan-preview'),missing=example('return-plan-needs-departure'),ground=example('return-plan-ground');
 assert.ok(Date.parse(ready.leaveAt)<Date.parse(ready.recommendedAirportArrivalAt));
 assert.ok(Date.parse(ready.recommendedAirportArrivalAt)<Date.parse(ready.flight.departureAt));
 assert.equal(missing.leaveAt,null);assert.equal(missing.flight.departureAt,null);
 assert.equal(ground.flight,null);assert.equal(ground.recommendedAirportArrivalAt,null);
});
test('proposed return preview request requires revision and explicit location consent',()=>{
 assertSchema('ReturnPlanPreviewRequest',{baseRevision:3});
 assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,origin:{kind:'current_location',locationConsent:true,latitude:24.7,longitude:46.7}});
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,origin:{kind:'current_location',locationConsent:false,latitude:24.7,longitude:46.7}}));
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,ownerId:'other'}));
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,manualDeparture:{airport:'IST',departureAt:'2027-01-05T02:00:00',zone:'Europe/Istanbul'}}));
});
