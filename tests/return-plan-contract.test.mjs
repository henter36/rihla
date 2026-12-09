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

test('proposed return contract accepts review prefill and unapproved airport candidates without breaking old previews',()=>{
 const missing=example('return-plan-needs-departure');
 const manualDeparture={airport:'IST',departureAt:'2027-01-05T02:00:00+03:00',zone:'Europe/Istanbul',terminal:null,bookingItemId:'booking'};
 const departureReview={bookingItemId:'booking',segmentId:'segment',manualDeparture,departureLocalDate:'2027-01-05',departureLocalMinute:120,reviewRequired:true};
 const candidate={airport:'IST',ident:'SYN',name:'Synthetic airport',country:'TR',city:'Istanbul',type:'large_airport',scheduledService:true,sourceUrl:'https://ourairports.com/data/',reviewRequired:true};
 assertSchema('ReturnPlanPreview',{...missing,departureReview,airportCandidates:[]});
 assertSchema('ReturnPlanPreview',{...missing,departureReview:null,airportCandidates:[candidate]});
 assert.throws(()=>assertSchema('ReturnPlanPreview',{...missing,departureReview:{...departureReview,reviewRequired:false}}));
 assert.throws(()=>assertSchema('ReturnPlanPreview',{...missing,airportCandidates:[{...candidate,placeId:'unverified'}]}));
});
test('proposed return contract distinguishes explicit ground return and traveler-confirmed airport selection',()=>{
 assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,returnKind:'ground',destination:{kind:'home_base'}});
 assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,returnKind:'auto',destination:{kind:'selected_airport',placeId:'synthetic',airport:'IST',terminal:null,confirm:true}});
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,returnKind:'ground',bookingItemId:'b'}));
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,returnKind:'ground',destination:{kind:'selected_airport',placeId:'synthetic',airport:'IST',terminal:null,confirm:true}}));
 assert.throws(()=>assertSchema('ReturnPlanPreviewRequest',{baseRevision:3,destination:{kind:'selected_airport',placeId:'synthetic',airport:'IST',terminal:null,confirm:false}}));
});
