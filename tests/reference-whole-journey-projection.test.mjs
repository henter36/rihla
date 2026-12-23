import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {prepareWholeReferenceDraft,restoreWholeReferenceDraft,prepareWholeReferenceTripRecord,readWholeReferenceTripRecord} from '../server/reference-whole-journey-snapshot.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {projectWholeReferenceJourney,runProjectedWholeReferenceFixture} from '../server/reference-whole-journey-projection.mjs';
import {validateAgainst} from './helpers/contract-schema.mjs';
import {ex,rawPlan,response} from './helpers/reference-whole-model-fixture.mjs';

const input=ex.input;
function project(value,settings={}){
 return projectWholeReferenceJourney({response:response(value),input,ownedAppointments:[],...settings});
}
const code=(result,value)=>result.issues?.some(issue=>issue.code===value);

test('approved example round-trips from independent model claims to the proposed conditional journey',()=>{
 const raw=rawPlan(),before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'conditional_draft');
 assert.deepEqual(result.pending,[]);
 assert.deepEqual(result.journey,ex.draft.journey);
 assert.deepEqual(raw,before);
 // Validate the reusable schema components. The current contract helper
 // intentionally fails on the group schema uniqueItems keyword; the full
 // group and envelope are checked against the approved example above and by
 // the independent whole-journey diagnostics.
 assert.deepEqual(validateAgainst('ReferencePlanV2Proposed',result.journey.referencePlan),[]);
 for(const stop of result.journey.stops)assert.deepEqual(validateAgainst('ReferenceCityStopV2Proposed',stop),[]);
 for(const segment of result.journey.travelSegments)assert.deepEqual(validateAgainst('ReferenceJourneyTransportV2Proposed',segment),[]);
 for(const group of result.journey.lodging){
  assert.equal(new Set(group.nights).size,group.nights.length);
  for(const option of group.options)assert.deepEqual(validateAgainst('ReferenceLodgingOptionV2Proposed',option),[]);
 }
});

test('source-reported prices and model-attributed traveler facts cannot become trusted evidence',()=>{
 const raw=rawPlan(),segment=raw.journey.travelSegments[1],option=raw.journey.lodging[0].options[0];
 segment.costEvidence={basis:'source_reported',citations:[{url:'https://example.test/fare',quote:'unverified fare'}]};
 option.priceEvidence={basis:'source_reported',citations:[{url:'https://example.test/hotel',quote:'unverified hotel'}]};
 segment.fromPlace.identity={basis:'traveler',citations:[]};
 const result=project(raw),j=result.journey;
 assert.equal(result.status,'conditional_draft');
 assert.equal(j.travelSegments[1].cost,null);
 assert.equal(j.lodging[0].options[0].pricePerNight,null);
 assert.equal(j.travelSegments[1].fromPlace.identity.basis,'unknown');
 assert.equal(j.travelSegments[1].bookingStatus,'proposal_only');
 assert.equal(j.lodging[0].options[0].protectedBookingId,null);
 assert.equal(j.lodging[0].selection,'proposed');
 assert.equal(j.bookingExecuted,false);
 assert.equal(JSON.stringify(j).includes('unverified fare'),false);
 assert.equal(JSON.stringify(j).includes('example.test/fare'),false);
});

test('closed versioned schema refuses injected verification, claims from another task and contradictory result branches',()=>{
 const raw=rawPlan();raw.journey.travelSegments[0].bookingStatus='confirmed_from_evidence';
 assert.throws(()=>project(raw),{code:'REFERENCE_RESPONSE_INVALID'});
 const wrong=response(rawPlan());wrong.identity.fingerprint='different';
 assert.throws(()=>project(rawPlan(),{response:wrong}),{code:'REFERENCE_DEFINITION_MISMATCH'});
 const bad=rawPlan();bad.journey=null;
 assert.throws(()=>project(bad),{code:'REFERENCE_RESPONSE_INVALID'});
 const question={schemaVersion:3,result:'needs_input',days:[],journey:null,question:{question:'هل الرحلة إلى مدريد؟',reason:'ambiguous_request'}};
 const schema=referenceWholeTaskDefinition().format.schema.properties.question;
 // Use the existing task-defined reason, without inventing a new enum.
 question.question.reason=schema.anyOf[0].properties.reason.enum[0];
 assert.deepEqual(project(question),{status:'needs_input',...question.question});
 question.journey=rawPlan().journey;
 assert.throws(()=>project(question),{code:'REFERENCE_RESPONSE_INVALID'});
});

test('nullable main timing and unresolved lodging remain visible conditional, not a fabricated booking',()=>{
 const raw=rawPlan(),segment=raw.journey.travelSegments[0];
 segment.departAt=null;segment.arriveAt=null;segment.durationMinutes=null;
 raw.journey.lodging[0].chosenOptionId=null;
 const result=project(raw);
 assert.equal(result.status,'conditional_draft');
 assert.ok(result.pending.some(p=>p.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
 assert.ok(result.pending.some(p=>p.code==='WHOLE_LODGING_SELECTION_UNKNOWN'));
 assert.equal(result.journey.travelSegments[0].departAt,null);
 assert.equal(result.journey.travelSegments[0].durationMinutes,null);
 assert.equal(result.journey.lodging[0].selection,'unselected');
});

test('unknown daily leg and known main-transport overlap require review without throwing away visits',()=>{
 const raw=rawPlan(),leg=raw.days[0].legs[0],segment=raw.journey.travelSegments[0];
 leg.departAt=null;leg.arriveAt=null;leg.durationMinutes=null;leg.mode=null;
 segment.arriveAt='2026-12-22T15:00:00+01:00';segment.durationMinutes=600;
 const result=project(raw);
 assert.equal(result.status,'review_needed');
 assert.equal(Object.hasOwn(result,'journey'),false);
 assert.ok(code(result,'WHOLE_VISIT_TRANSPORT_OVERLAP'));
 assert.ok(result.pending.some(p=>p.code==='WHOLE_DAILY_TRANSPORT_UNKNOWN'));
 assert.equal(result.candidate.referencePlan.days[0].visits.length,1);
 assert.equal(result.candidate.referencePlan.days[0].legs[0].durationMinutes,null);
});

test('mismatched trusted appointment context is refused; omitted appointment cannot be accepted',()=>{
 const raw=rawPlan(),day=raw.days[1],visit=day.visits[0];
 const dated={...input,planning:{zone:day.zone},fixedAppointments:[{date:day.date,title:visit.title,place:visit.place.name,start:visit.start,duration:visit.durationMinutes}]};
 const {ownedAppointments}=referenceWholeInput(dated);
 assert.throws(()=>project(raw,{input:dated}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 const missing=project(raw,{input:dated,ownedAppointments});
 assert.equal(missing.status,'review_needed');
 assert.ok(code(missing,'PROTECTED_MISSING'));
 visit.kind='protected';visit.protectedActivityId=ownedAppointments[0].id;
 const valid=project(raw,{input:dated,ownedAppointments});
 assert.equal(valid.status,'conditional_draft');
 assert.equal(valid.journey.referencePlan.days[1].visits[0].protectedActivityId,ownedAppointments[0].id);
});

test('historical unverified event moves to a preliminary option without adapting V1',()=>{
 const raw=rawPlan(),day=raw.days[0],visit=day.visits[0];
 visit.kind='event';
 const result=project(raw,{legacyCal07:true}),candidate=result.candidate.referencePlan.days[0];
 assert.equal(result.status,'review_needed');
 assert.ok(code(result,'WHOLE_DAILY_EVENT_REVIEW'));
 assert.equal(candidate.visits.length,0);
 assert.equal(candidate.preliminaryOptions[0].id,visit.id);
});

test('explicit traveler windows and required daily mobility are reviewed, defaults are not hard constraints',()=>{
 const raw=rawPlan();
 const result=project(raw,{input:{...input,planning:{start:600,end:960,mobility:{kind:'require',modes:['walk']}}}});
 assert.equal(result.status,'review_needed');
 assert.ok(code(result,'WHOLE_REQUEST_WINDOW_REVIEW'));
 assert.ok(code(result,'WHOLE_REQUEST_MOBILITY_REVIEW'));
 const different=rawPlan();different.journey.origin.city='Different city';
 const review=project(different);
 assert.ok(code(review,'WHOLE_ORIGIN_CONTEXT_REVIEW'));
 assert.equal(review.status,'review_needed');
});

test('minute-only timestamps gain seconds without changing the instant and malformed claims are not approved',()=>{
 const raw=rawPlan();
 raw.days[0].legs[0].departAt='2026-12-22T13:00+01:00';
 raw.journey.travelSegments[0].departAt='2026-12-22T07:00+03:00';
 const result=project(raw);
 assert.equal(result.status,'conditional_draft');
 assert.equal(result.journey.referencePlan.days[0].legs[0].departAt,'2026-12-22T13:00:00+01:00');
 assert.equal(result.journey.travelSegments[0].departAt,'2026-12-22T07:00:00+03:00');
 raw.journey.lodging[0].options[0].name=' ';
 const invalid=project(raw);
 assert.equal(invalid.status,'review_needed');
 assert.ok(code(invalid,'WHOLE_LODGING_CLAIM_REVIEW'));
});


test('synthetic whole-task transport and projection use the same request snapshot, and recheck trusted appointments',async()=>{
 const raw=rawPlan(),request=structuredClone(input),calls=[],reads=[];
 const result=await runProjectedWholeReferenceFixture(request,{readOwnedAppointments:requestId=>{reads.push(requestId);return []},
  fetcher:async(url,options)=>{
   calls.push(JSON.parse(JSON.parse(options.body).input));
   request.origin='Mutated while awaiting transport';
   return {ok:true,json:async()=>response(raw).raw};
  }});
 assert.equal(calls.length,1);
 assert.deepEqual(reads,[input.requestId,input.requestId]);
 assert.equal(calls[0].origin,input.origin);
 assert.equal(calls[0].planning.basePlace,null);
 assert.equal(Object.hasOwn(calls[0],'requestId'),false);
 assert.equal(result.status,'conditional_draft');
 assert.deepEqual(result.journey,ex.draft.journey);
 let contexts=0;
 await assert.rejects(runProjectedWholeReferenceFixture(input,{readOwnedAppointments:()=>++contexts===1?[]:[{id:'changed'}],
  fetcher:async()=>({ok:true,json:async()=>response(raw).raw})}),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 assert.equal(contexts,2);
});

test('explicit destination metadata is checked without replacing the model plan or requiring metadata for free text',()=>{
 const raw=rawPlan(),before=structuredClone(raw);
 const matchingInputs=[
  {...input,destinationCity:' madrid ',destinationCountry:'إسبانيا'},
  {...input,destinationCity:'Sevilla'},
  {...input,destinationCountry:'إسبانيا'},
  input,
 ];
 for(const requested of matchingInputs){
  const result=project(raw,{input:requested});
  assert.equal(result.status,'conditional_draft');
  assert.deepEqual(result.journey,ex.draft.journey);
 }
 const mismatches=[
  {...input,destination:'طوكيو',destinationCity:'Tokyo',destinationCountry:'اليابان'},
  {...input,destinationCity:'Madrid',destinationCountry:'اليابان'},
  {...input,destinationCountry:'اليابان'},
  {...input,destinationCity:'Tokyo'},
 ];
 for(const requested of mismatches){
  const result=project(raw,{input:requested});
  assert.equal(result.status,'review_needed','explicit destination must not silently disappear');
  assert.ok(code(result,'WHOLE_DESTINATION_CONTEXT_REVIEW'));
  assert.deepEqual(result.candidate,ex.draft.journey);
 }
 // A matching city on one stop and country on another is not a match.
 const split=rawPlan();
 split.journey.stops[0].country='فرنسا';
 const result=project(split,{input:{...input,destinationCity:'Madrid',destinationCountry:'إسبانيا'}});
 assert.equal(result.status,'review_needed');
 assert.ok(code(result,'WHOLE_DESTINATION_CONTEXT_REVIEW'));
 assert.equal(result.candidate.stops[0].country,'فرنسا');
 assert.deepEqual(raw,before);
});


test('overnight origin arrival survives model projection, snapshot, approval and saved readback',()=>{
 const raw=rawPlan(),{journey,days}=raw,flight=journey.travelSegments.at(-1),day=days.at(-1);
 journey.stops.at(-1).departureDate='2026-12-24';
 Object.assign(flight,{departAt:'2026-12-24T22:00:00+01:00',arriveAt:'2026-12-25T06:00:00+03:00',durationMinutes:360});
 journey.lodging.pop();journey.dayBindings.at(-2).lodgingGroupId=null;
 journey.dayBindings.at(-1).stopId='origin';
 Object.assign(day,{city:journey.origin.city,zone:journey.origin.zone,start:360,end:720,
  startPlace:structuredClone(flight.toPlace),endPlace:structuredClone(flight.toPlace),visits:[],legs:[],preliminaryOptions:[]});
 const before=structuredClone(raw),result=project(raw);
 assert.equal(result.status,'conditional_draft');
 assert.deepEqual(result.pending,[]);
 assert.deepEqual(raw,before);
 assert.deepEqual(validateAgainst('ReferenceJourneyDayBindingV2Proposed',result.journey.dayBindings.at(-1)),[]);
 const context={input,ownedAppointments:[]},trip=ex.draft.trip;
 const snapshot=prepareWholeReferenceDraft({tripId:trip.id,revision:trip.revision,journey:result.journey,context});
 const storedBody=JSON.stringify(snapshot),expectedFingerprint=createHash('sha256').update(storedBody).digest('hex');
 assert.deepEqual(restoreWholeReferenceDraft(JSON.parse(storedBody)),snapshot);
 const saved=prepareWholeReferenceTripRecord({storedBody,expectedFingerprint,context,
  approval:{saveMode:'planning',baseRevision:trip.revision,acceptTentativeActivities:true}});
 assert.deepEqual(readWholeReferenceTripRecord(JSON.parse(JSON.stringify(saved))).trip.journey,result.journey);
 assert.equal(saved.trip.journey.bookingExecuted,false);
 assert.deepEqual(saved.trip.journey.referencePlan.days.at(-1).legs,[]);
 assert.equal(saved.trip.journey.dayBindings.at(-1).lodgingGroupId,null);
});

test('a known flight arrival within an owned appointment preserves the appointment in a review candidate',()=>{
 const raw=rawPlan(),day=raw.days[0],visit=day.visits[0],flight=raw.journey.travelSegments[0];
 const dated={...input,planning:{zone:day.zone},fixedAppointments:[{date:day.date,title:visit.title,place:visit.place.name,start:visit.start,duration:visit.durationMinutes}]};
 const {ownedAppointments}=referenceWholeInput(dated);
 visit.kind='protected';visit.protectedActivityId=ownedAppointments[0].id;
 Object.assign(flight,{departAt:null,arriveAt:'2026-12-22T15:00:00+01:00',durationMinutes:null});
 const before=structuredClone(raw),result=project(raw,{input:dated,ownedAppointments});
 assert.equal(result.status,'review_needed');
 assert.ok(code(result,'WHOLE_VISIT_TRANSPORT_OVERLAP'));
 assert.equal(code(result,'PROTECTED_CONFLICT'),false);
 const candidate=result.candidate.referencePlan.days[0].visits[0];
 assert.equal(candidate.protectedActivityId,visit.protectedActivityId);
 assert.equal(candidate.start,visit.start);
 assert.equal(candidate.durationMinutes,visit.durationMinutes);
 assert.equal(result.candidate.travelSegments[0].departAt,null);
 assert.equal(result.candidate.travelSegments[0].durationMinutes,null);
 assert.deepEqual(raw,before);
});

test('a complete day before arrival or after departure stays available for review, never a planning draft',()=>{
 for(const [index,change,dayIndex] of [
  [0,{departAt:'2026-12-22T19:00:00+03:00',arriveAt:'2026-12-22T23:00:00+01:00',durationMinutes:360},0],
  [2,{departAt:'2026-12-25T01:00:00+01:00',arriveAt:'2026-12-25T09:00:00+03:00'},3],
  [1,{departAt:'2026-12-24T17:00:00Z',arriveAt:null,durationMinutes:null},2],
  [2,{departAt:null,arriveAt:'2026-12-25T10:00:00+03:00',durationMinutes:null},3]
 ]){
  const raw=rawPlan();
  Object.assign(raw.journey.travelSegments[index],change);
  const before=structuredClone(raw),result=project(raw);
  assert.equal(result.status,'review_needed');
  const day=raw.days[dayIndex];
  const conflicts=result.issues.filter(i=>i.code==='WHOLE_TRANSPORT_ORDER_CONFLICT'&&i.dayId===day.id);
  assert.ok(conflicts.some(i=>i.subjectId===day.visits[0].id));
  assert.ok(conflicts.some(i=>i.subjectId===day.legs[0].id));
  assert.equal(result.candidate.referencePlan.days.length,4);
  assert.equal(result.candidate.travelSegments[index].arriveAt,raw.journey.travelSegments[index].arriveAt);
  if(change.durationMinutes===null)assert.ok(result.pending.some(i=>i.code==='WHOLE_TRANSPORT_TIMING_UNKNOWN'));
  assert.deepEqual(raw,before);
 }
});
