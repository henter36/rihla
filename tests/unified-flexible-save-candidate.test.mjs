import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareFirstFlexibleTrip} from '../server/unified-flexible-save-candidate.mjs';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function fixture(){
 const unknown={value:null,source:'unknown'};
 const request={requestId:id(1),draftId:null,tripId:null,baseRevision:null,intent:'plan',
  context:{destination:{value:'Fixture destination',source:'typed'},origin:unknown,returnCity:unknown,party:unknown,
   timingSource:'unknown',preferences:{pace:null,noCar:null,budget:null},selectedPlaceRefs:['fixture-place'],
   protectedBookingRefs:['fixture-booking'],fixedAppointmentRefs:[],messages:[]},
  timing:{startDate:null,endDate:null,window:null,durationDays:null,season:null},authorizationRef:'fixture-auth-ref'};
 const outcome={kind:'flexible',requestId:id(1),draftId:id(2),tripId:null,revision:3,readiness:'conditional',
  sources:[],uncertainties:['Fixture'],bookingExecuted:false,plan:{suggestedDurationDays:null,
   stops:[{id:'s1',city:'Fixture city',suggestedNights:null,reason:'Fixture'}],experiences:[],
   suggestedPeriod:null,estimatedCost:null,unknownCosts:['lodging'],constraints:[]}};
 const save={requestId:id(1),draftId:id(2),resultRevision:3,tripId:null,baseRevision:null};
 return {request,outcome,save,tripId:id(3)};
}
test('first save candidate retains context and distinct identity without storing authorization reference',()=>{
 const input=fixture(),before=structuredClone(input);
 const candidate=prepareFirstFlexibleTrip(input);
 assert.deepEqual(candidate,{kind:'flexible',id:id(3),draftId:id(2),requestId:id(1),revision:1,
  context:input.request.context,timing:input.request.timing,sources:[],uncertainties:['Fixture'],
  bookingExecuted:false,readiness:'conditional',plan:input.outcome.plan});
 assert.ok(!Object.hasOwn(candidate,'authorizationRef'));
 assert.deepEqual(input,before);
 candidate.context.protectedBookingRefs.push('changed');
 assert.deepEqual(input,before);
});
test('single travel date and holiday window remain as supplied',()=>{
 const input=fixture();
 input.request.timing.startDate='2027-01-03';
 input.request.timing.window={startDate:'2027-01-01',endDate:'2027-01-10',label:'Fixture holiday',source:'holiday'};
 const result=prepareFirstFlexibleTrip(input);
 assert.deepEqual(result.timing,input.request.timing);
 assert.equal(result.timing.endDate,null);
});
test('mismatched result revision, request or draft is stale',()=>{
 for(const [field,value] of [['resultRevision',2],['requestId',id(8)],['draftId',id(9)]]){
  const input=fixture();input.save[field]=value;
  assert.throws(()=>prepareFirstFlexibleTrip(input),{code:'UNIFIED_FLEXIBLE_SAVE_STALE'});
 }
});
test('first-save candidate cannot overwrite an existing trip or reuse the draft identity',()=>{
 const input=fixture();input.save.tripId=id(7);input.save.baseRevision=1;
 assert.throws(()=>prepareFirstFlexibleTrip(input),{code:'UNIFIED_FLEXIBLE_SAVE_IDENTITY_MISMATCH'});
 const other=fixture();other.tripId=other.outcome.draftId;
 assert.throws(()=>prepareFirstFlexibleTrip(other),{code:'UNIFIED_FLEXIBLE_SAVE_IDENTITY_MISMATCH'});
});
test('reject inconsistent outcome without changing it or claiming a booking',()=>{
 const input=fixture();input.outcome.bookingExecuted=true;
 assert.throws(()=>prepareFirstFlexibleTrip(input),{code:'UNIFIED_FLEXIBLE_SAVE_KIND_MISMATCH'});
 const other=fixture();other.outcome.plan.experiences=[{stopId:'missing',sourceIds:[]}];
 const before=structuredClone(other);
 assert.throws(()=>prepareFirstFlexibleTrip(other),{code:'UNIFIED_FLEXIBLE_SAVE_REVIEW_REQUIRED'});
 assert.deepEqual(other,before);
});
