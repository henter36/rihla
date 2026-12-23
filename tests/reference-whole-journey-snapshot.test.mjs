import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {prepareWholeReferenceDraft,restoreWholeReferenceDraft,prepareWholeReferenceTripRecord,
 readWholeReferenceTripRecord} from '../server/reference-whole-journey-snapshot.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {restoreReferenceDraftSnapshot} from '../server/reference-draft-snapshot.mjs';

const example=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const identity=example.draft.trip;
const context={input:example.input,ownedAppointments:[]};
const fresh=()=>structuredClone(example.draft.journey);
const prepare=(journey=fresh(),ctx=context)=>prepareWholeReferenceDraft({tripId:identity.id,revision:identity.revision,journey,context:ctx});
const approval={saveMode:'planning',baseRevision:identity.revision,acceptTentativeActivities:true};
const fingerprint=body=>createHash('sha256').update(body).digest('hex');
function save(snapshot=prepare(),ctx=context,ack=approval){
 const storedBody=JSON.stringify(snapshot);
 return prepareWholeReferenceTripRecord({storedBody,expectedFingerprint:fingerprint(storedBody),approval:ack,context:ctx});
}
const invalid={code:'REFERENCE_WHOLE_SNAPSHOT_INVALID'};

test('exact example survives serialization, restoration and planning approval without dropping transport or lodging alternatives',()=>{
 const journey=fresh(),snapshot=prepare(journey);
 assert.equal(snapshot.version,6);
 const restored=restoreWholeReferenceDraft(JSON.parse(JSON.stringify(snapshot)));
 assert.deepEqual(restored,snapshot);
 assert.deepEqual(restored.journey,journey);
 const record=save(restored);
 assert.equal(record.schemaVersion,4);
 assert.equal(record.kind,'private_reference_trip');
 assert.equal(record.trip.id,identity.id);
 assert.equal(record.trip.revision,identity.revision+1);
 assert.deepEqual(readWholeReferenceTripRecord(JSON.parse(JSON.stringify(record))),record);
 assert.deepEqual(record.trip.journey,example.draft.journey);
 assert.equal(record.trip.journey.bookingExecuted,false);
 journey.lodging[0].options[0].name='mutation';
 assert.notEqual(snapshot.journey.lodging[0].options[0].name,'mutation');
 assert.throws(()=>restoreReferenceDraftSnapshot(snapshot),{code:'REFERENCE_DRAFT_SNAPSHOT_INVALID'});
});

test('unresolved timing and unselected lodging survive without default values',()=>{
 const journey=fresh(),trip=journey.travelSegments[0],group=journey.lodging[0];
 trip.departAt=null;trip.arriveAt=null;trip.durationMinutes=null;
 group.chosenOptionId=null;group.selection='unselected';
 assert.deepEqual(save(prepare(journey)).trip.journey,journey);
});

test('explicitly unresolved daily arrival remains null while known departure and duration survive saving',()=>{
 const journey=fresh(),leg=journey.referencePlan.days[0].legs[0];
 leg.arriveAt=null;
 const record=save(prepare(journey));
 assert.deepEqual(readWholeReferenceTripRecord(record).trip.journey,journey);
});

test('closed snapshot and saved-record shape refuse injected fields and incompatible versions',()=>{
 const mutations=[
  x=>{x.version=3},
  x=>{x.rawResponse='provider output'},
  x=>{x.trip.ownerId='not authoritative'},
  x=>{x.journey.bookingExecuted=true},
  x=>{x.journey.referencePlan.version=1},
  x=>{x.journey.referencePlan.readiness='planning'},
  x=>{x.journey.referencePlan.days[0].legs[0].raw='hidden'},
  x=>{delete x.journey.referencePlan.days[0].legs[0].cost},
  x=>{x.journey.lodging[0].options[0].sourceIds=['fake']},
  x=>{x.journey.travelSegments[0].fromPlace.identity.verification='supported'},
  x=>{x.journey.travelSegments[0].bookingStatus='confirmed_from_evidence'},
  x=>{x.journey.lodging[0].options[0].protectedBookingId='untrusted'},
  x=>{x.journey.lodging[0].selection='traveler_selected'},
 ];
 for(const mutate of mutations){
  const snapshot=prepare();mutate(snapshot);
  assert.throws(()=>restoreWholeReferenceDraft(snapshot),invalid);
 }
 const record=save();
 record.trip.journey.referencePlan.sources=[{id:'fabricated'}];
 assert.throws(()=>readWholeReferenceTripRecord(record),invalid);
});

test('only explicit estimates survive, including the original unit; no fabricated retrieval time',()=>{
 const mutations=[
  j=>{j.travelSegments[1].costEvidence.basis='source_reported'},
  j=>{j.travelSegments[1].cost.fetchedAt='2026-12-18T12:00:00Z'},
  j=>{j.travelSegments[1].alternatives[0].cost.amount=-1},
  j=>{j.lodging[0].options[0].pricePerNight.unit='vehicle'},
  j=>{j.travelSegments[0].costEvidence.basis='model_estimate'},
  j=>{j.referencePlan.days[0].legs[0].alternatives=[{}]},
 ];
 for(const mutate of mutations){
  const journey=fresh();mutate(journey);
  assert.throws(()=>prepare(journey),invalid);
 }
});

test('reject cross-city and daily-schedule contradictions, missing days, duplicate nights and missing legs',()=>{
 const mutations=[
  j=>{j.dayBindings[0].stopId=j.stops[1].id},
  j=>{j.lodging[0].nights.push(j.lodging[0].nights[0])},
  j=>{j.travelSegments[0].toStopId=j.stops[1].id},
  j=>{j.travelSegments[0].durationMinutes+=20},
  j=>{j.referencePlan.days[0].legs.pop()},
  j=>{j.referencePlan.days.pop()},
  j=>{delete j.referencePlan.days[0].legs[0].arriveAt},
  j=>{j.referencePlan.days[0].legs[0].durationMinutes=-1},
 ];
 for(const mutate of mutations){
  const journey=fresh();mutate(journey);
  assert.throws(()=>prepare(journey),invalid);
 }
});

test('a stored fingerprint binds exact serialized body and approval revision',()=>{
 const snapshot=prepare(),storedBody=JSON.stringify(snapshot);
 assert.throws(()=>prepareWholeReferenceTripRecord({storedBody:storedBody+' ',expectedFingerprint:fingerprint(storedBody),approval,context}),
  {code:'REFERENCE_APPROVAL_STALE'});
 assert.throws(()=>save(snapshot,context,{...approval,baseRevision:2}),{code:'REFERENCE_APPROVAL_STALE'});
 assert.throws(()=>save(snapshot,context,{...approval,acceptTentativeActivities:false}),{code:'REFERENCE_PLANNING_APPROVAL_REQUIRED'});
 assert.throws(()=>save(snapshot,context,{...approval,journey:fresh()}),{code:'REFERENCE_PLANNING_APPROVAL_REQUIRED'});
});

test('input dates, travelers and chosen windows cannot be silently changed at preparation or approval',()=>{
 const variants=[
  {...example.input,origin:'different city'},
  {...example.input,endDate:'2026-12-26'},
  {...example.input,travelers:{adults:3,children:1}},
  {...example.input,planning:{start:800,end:1000}},
 ];
 for(const input of variants){
  const ctx={input,ownedAppointments:[]};
  assert.throws(()=>prepare(fresh(),ctx),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
  assert.throws(()=>save(prepare(),ctx),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 }
});

test('protected appointments are checked against trusted context at both steps, not self-attested by the stored draft',()=>{
 const journey=fresh(),day=journey.referencePlan.days[0],visit=day.visits[0];
 const input={...example.input,planning:{zone:day.zone},
  fixedAppointments:[{date:day.date,title:visit.title,place:visit.place.name,start:visit.start,duration:visit.durationMinutes}]};
 const {ownedAppointments}=referenceWholeInput(input),ctx={input,ownedAppointments};
 assert.throws(()=>prepare(journey,ctx),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 visit.kind='protected';visit.protectedActivityId=ownedAppointments[0].id;
 const snapshot=prepare(journey,ctx);
 assert.deepEqual(save(snapshot,ctx).trip.journey,journey);
 assert.deepEqual(restoreWholeReferenceDraft(snapshot),snapshot);
 assert.throws(()=>save(snapshot,context),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.throws(()=>save(snapshot,{input,ownedAppointments:[]}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
});

test('preparation and approval independently bind explicit destination metadata to the same stop',()=>{
 const match={input:{...example.input,destinationCity:' madrid ',destinationCountry:'إسبانيا'},ownedAppointments:[]};
 const snapshot=prepare(fresh(),match);
 assert.deepEqual(save(snapshot,match).trip.journey,example.draft.journey);
 const mismatches=[
  {...example.input,destination:'طوكيو',destinationCity:'Tokyo',destinationCountry:'اليابان'},
  {...example.input,destinationCity:'Madrid',destinationCountry:'اليابان'},
  {...example.input,destinationCountry:'اليابان'},
 ];
 for(const input of mismatches){
  const ctx={input,ownedAppointments:[]};
  assert.throws(()=>prepare(fresh(),ctx),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
  assert.throws(()=>save(snapshot,ctx),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 }
});

test('previously admitted partial main timing remains readable but cannot be newly prepared or approved when an endpoint conflicts',()=>{
 const earlier=prepare(),record=save(earlier);
 for(const journey of [earlier.journey,record.trip.journey]){
  Object.assign(journey.travelSegments[0],{departAt:null,arriveAt:'2026-12-22T15:00:00+01:00',durationMinutes:null});
 }
 const before=structuredClone({earlier,record});
 assert.deepEqual(restoreWholeReferenceDraft(earlier),earlier);
 assert.deepEqual(readWholeReferenceTripRecord(record),record);
 assert.throws(()=>prepare(earlier.journey),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.throws(()=>save(earlier),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.deepEqual({earlier,record},before);
 // Compatibility does not relax the earlier complete-interval check.
 const conflicting=structuredClone(record);
 Object.assign(conflicting.trip.journey.travelSegments[0],{departAt:'2026-12-22T07:00:00+03:00',durationMinutes:600});
 assert.throws(()=>readWholeReferenceTripRecord(conflicting),invalid);
});

test('legacy trips with visits after departure remain readable but cannot be approved again',()=>{
 const earlier=prepare(),record=save(earlier);
 for(const journey of [earlier.journey,record.trip.journey]){
  Object.assign(journey.travelSegments.at(-1),{departAt:'2026-12-25T07:00:00Z',arriveAt:null,durationMinutes:null});
 }
 assert.deepEqual(restoreWholeReferenceDraft(earlier),earlier);
 assert.deepEqual(readWholeReferenceTripRecord(record),record);
 assert.throws(()=>prepare(earlier.journey),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.throws(()=>save(earlier),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
});
