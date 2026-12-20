import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectDatedDestinationSnapshot} from '../server/unified-dated-destination-diagnostics.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
function fixture(){
 const {request,draft}=structuredClone(example);
 const identity={draftId:draft.draftId,tripId:draft.tripId,revision:1,status:'preview'};
 // Independent synthetic owner appointment, not reconstructed from the candidate.
 const ownedAppointments=[{ref:'fixture-protected-appointment',id:'fixture-protected-appointment',
  date:'2026-12-23',zone:'Europe/Madrid',title:'زيارة مدريد الثانية — اصطناعية',
  place:'زيارة مدريد الثانية — اصطناعية',start:600,durationMinutes:360}];
 return {snapshot:draft,context:{request,identity,ownedAppointments}};
}
function inspect(f){return inspectDatedDestinationSnapshot(f.snapshot,f.context)}
function expectCode(f,code){assert.ok(inspect(f).some(i=>i.code===code),JSON.stringify(inspect(f)))}
function setCity(f,key,value){
 const field={value,source:'typed'};
 f.snapshot.context[key]=structuredClone(field);
 f.context.request.context[key]=structuredClone(field);
}
function availableBoundary(f,role){
 const journey=f.snapshot.journey,b=journey[role],outbound=role==='outbound';
 b.status='segment_available';
 b.segment={...structuredClone(journey.intercity[0]),id:'boundary-'+role,role,
  fromStopId:outbound?'origin':b.stopId,toStopId:outbound?b.stopId:'return_city',
  departAt:null,arriveAt:null,durationMinutes:null};
}
test('approved synthetic example and saved identity pass without mutation',()=>{
 const f=fixture(),before=structuredClone(f);
 assert.deepEqual(inspect(f),[]);
 assert.deepEqual(f,before);
 f.snapshot.status='saved';f.context.identity.status='saved';
 assert.deepEqual(inspect(f),[]);
});
test('requires trusted independent identity and appointment context',()=>{
 const f=fixture();
 assert.throws(()=>inspectDatedDestinationSnapshot(f.snapshot),{code:'DATED_DESTINATION_CONTEXT_REQUIRED'});
 delete f.context.ownedAppointments;
 assert.throws(()=>inspect(f),{code:'DATED_DESTINATION_CONTEXT_REQUIRED'});
});
for(const [field,value,code] of [
 ['tripId','other-trip','DATED_DESTINATION_IDENTITY_MISMATCH'],
 ['revision',2,'DATED_DESTINATION_IDENTITY_MISMATCH'],
 ['requestId','other-request','DATED_DESTINATION_IDENTITY_MISMATCH'],
 ['status','saved','DATED_DESTINATION_IDENTITY_MISMATCH'],
 ['bookingExecuted',true,'DATED_DESTINATION_CLAIM_INVALID'],
 ['readiness','ready','DATED_DESTINATION_CLAIM_INVALID']
]){
 test('rejects '+field+' inconsistent with authorized snapshot',()=>{
  const f=fixture();f.snapshot[field]=value;expectCode(f,code);
 });
}
test('model cannot fill missing origin, change dates or invent total cost',()=>{
 const f=fixture();
 f.snapshot.context.origin={value:'Riyadh',source:'suggestion'};
 f.snapshot.timing.startDate='2026-12-21';
 f.snapshot.journey.estimatedTotalCost={amount:10,currency:'EUR'};
 expectCode(f,'DATED_DESTINATION_CONTEXT_MISMATCH');
 expectCode(f,'DATED_DESTINATION_CLAIM_INVALID');
});
test('both known endpoint cities require a different reviewed path',()=>{
 const f=fixture();setCity(f,'origin','Riyadh');setCity(f,'returnCity','Jeddah');
 expectCode(f,'DATED_DESTINATION_REQUEST_MISMATCH');
});
for(const [role,city] of [['outbound','origin'],['return','returnCity']]){
 test(role+' cannot claim segment for unknown city, but known city may stay unresolved',()=>{
  const f=fixture();availableBoundary(f,role);
  expectCode(f,'DATED_DESTINATION_BOUNDARY_SEGMENT_INVALID');
  setCity(f,city,'Riyadh');
  assert.deepEqual(inspect(f),[]);
  f.snapshot.journey[role].status='unresolved';f.snapshot.journey[role].segment=null;
  assert.deepEqual(inspect(f),[]);
 });
}
test('return is bound to reserved return_city rather than origin',()=>{
 const f=fixture();setCity(f,'returnCity','Jeddah');availableBoundary(f,'return');
 f.snapshot.journey.return.segment.toStopId='origin';
 expectCode(f,'DATED_DESTINATION_BOUNDARY_SEGMENT_INVALID');
});
test('stop ids, boundary anchors, and intercity chain must be consistent',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.stops[0].id='origin';j.outbound.stopId='incorrect';j.intercity[0].role='return';
 expectCode(f,'DATED_DESTINATION_ID_INVALID');
 expectCode(f,'DATED_DESTINATION_BOUNDARY_STOP_MISMATCH');
 expectCode(f,'DATED_DESTINATION_INTERCITY_CHAIN_MISMATCH');
});
test('main transport id cannot be reused by a daily leg',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.referencePlan.days[0].legs[0].id=j.intercity[0].id;
 expectCode(f,'DATED_DESTINATION_TRANSPORT_REUSED');
});
test('last unresolved travel date can remain pending without inventing a visit or bed',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.referencePlan.days.pop();j.dayBindings.pop();j.pendingTravelDates.push('2026-12-25');
 assert.deepEqual(inspect(f),[]);
 j.pendingTravelDates.push('2026-12-25');
 expectCode(f,'DATED_DESTINATION_DATE_COVERAGE');
});
test('interior pending day and absent day are diagnosed',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.referencePlan.days.splice(2,1);j.dayBindings.splice(2,1);
 expectCode(f,'DATED_DESTINATION_DATE_COVERAGE');
 j.pendingTravelDates.push('2026-12-24');
 expectCode(f,'DATED_DESTINATION_PENDING_DATE_INVALID');
});
test('large date span does not require allocating a calendar',()=>{
 const f=fixture();
 f.context.request.timing.endDate='9999-12-31';f.snapshot.timing.endDate='9999-12-31';
 expectCode(f,'DATED_DESTINATION_DATE_COVERAGE');
});
test('invalid stop dates and a mismatched binding cannot pass',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.stops[0].arrivalDate='2026-12-23';j.dayBindings[0].stopId='return_city';
 expectCode(f,'DATED_DESTINATION_DAY_BINDING_INVALID');
 j.stops[0].departureDate='2026-02-30';
 expectCode(f,'DATED_DESTINATION_STOP_DATES_INVALID');
});
test('missing and duplicate day bindings are both detected',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.dayBindings[1]=structuredClone(j.dayBindings[0]);
 expectCode(f,'DATED_DESTINATION_DAY_BINDING_INVALID');
 expectCode(f,'DATED_DESTINATION_DAY_BINDING_MISSING');
});
test('explicit nights preserved, missing lodging not fabricated',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.lodging.pop();j.dayBindings[2].lodgingGroupId=null;
 assert.deepEqual(inspect(f),[]);
 j.dayBindings[0].lodgingGroupId=null;
 expectCode(f,'DATED_DESTINATION_DAY_LODGING_MISMATCH');
});
test('duplicate nights and invalid options cannot be treated as lodging',()=>{
 const f=fixture(),j=f.snapshot.journey;
 j.lodging[1].nights.push('2026-12-23');j.lodging[0].chosenOptionId='not-an-option';
 expectCode(f,'DATED_DESTINATION_LODGING_NIGHT_DUPLICATE');
 expectCode(f,'DATED_DESTINATION_LODGING_NIGHTS_INVALID');
 expectCode(f,'DATED_DESTINATION_LODGING_SELECTION_INVALID');
});
test('fixed appointment cannot be shifted, invented, omitted or supplied without trusted ref',()=>{
 const f=fixture(),day=f.snapshot.journey.referencePlan.days[1];
 day.visits[0].start++;
 expectCode(f,'PROTECTED_CONFLICT');
 day.visits[0].protectedActivityId='model-invented';
 expectCode(f,'PROTECTED_CONFLICT');expectCode(f,'PROTECTED_MISSING');
 day.visits=[];
 expectCode(f,'PROTECTED_MISSING');
 f.context.ownedAppointments=[];
 expectCode(f,'DATED_DESTINATION_PROTECTED_CONTEXT_MISMATCH');
});
test('booking claim without a resolved booking context stays for review',()=>{
 const f=fixture();
 f.snapshot.journey.intercity[0].bookingStatus='confirmed_from_evidence';
 expectCode(f,'DATED_DESTINATION_PROTECTED_BOOKING_REVIEW');
 f.snapshot.journey.intercity[0].bookingStatus='proposal_only';
 f.snapshot.context.protectedBookingRefs.push('owned-booking');
 f.context.request.context.protectedBookingRefs.push('owned-booking');
 expectCode(f,'DATED_DESTINATION_PROTECTED_BOOKING_REVIEW');
});
