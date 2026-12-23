import test from 'node:test';
import assert from 'node:assert/strict';
import {openTravelerTest} from '../mobile/ui/traveler-test-session.cjs';
import {createApiSource} from '../mobile/ui/api-source.cjs';
import {calibrationOutcome} from '../mobile/ui/calibration-outcome.cjs';
import {travelFields,caseProblem,travelProblem,validateBinding,prepareCase,caseLabel} from '../mobile/ui/traveler-case.cjs';
import {initialForm,buildRequest} from '../mobile/ui/new-trip-model.cjs';
import {discoverPilot} from '../mobile/ui/operator-recovery.cjs';

const runId='CPT-CAL-05-20270215',requestId='55555555-5555-4555-8555-555555555555';
const input={origin:'الرياض',originCountry:'السعودية',destination:'كيب تاون',requestId,
 startDate:'2027-02-15',endDate:'2027-02-20',travelers:{adults:2,children:1},consent:true,
 planning:{zone:'Africa/Johannesburg',mobility:{kind:'prefer',modes:['car','walk']}},
 activityPreferences:{interests:['nature','family'],childAges:[3]}};
const scenario={preferences:'طبيعة وتجارب عائلية',arrival:{earliest:'2027-02-15T12:00:00+02:00',latest:'2027-02-15T12:00:00+02:00'}};
const item={mode:'rehearsal',runId,input,scenario};
const form={...initialForm(),origin:input.origin,destination:input.destination,startDate:input.startDate,days:6,
 adults:2,children:1,wholeJourney:true,multimodal:true,travelModes:['walk','car'],arrival:'12:00',
 interests:['family','nature'],childAges:[3]};

test('operator binding rejects another case, historical request or transport before session delivery',async()=>{
 for(const change of [{mode:'live'},{runId:'MAD-SEV-CAL-03-20270122'},{input:{...input,requestId:'other'}},{scenario:null}]){
  assert.throws(()=>validateBinding({...item,...change},'rehearsal'),/Unexpected traveler/);
 }
 assert.equal(validateBinding(item,'rehearsal'),item);
 assert.throws(()=>createApiSource({base:'http://127.0.0.1:8788',token:'unused',travelerCase:item}),/Unexpected traveler/);
 const host={location:{origin:'http://127.0.0.1:8788'},takeTravelerCase:()=>item,
  takeTravelerSession:()=>assert.fail('must validate case first'),fetch:async()=>Response.json({
   mode:'whole-reference-operator-pilot',fixture:true,providerResponses:'operator-pilot-test',openaiConfigured:false,
   database:'persistent_sqlite',liveCalibrationRun:'PAR-CAL-06-20270202',mapsConfigured:false,bookingChanges:false,
   generationStrategy:'reference_model',referenceWholeJourneyVersion:2,referenceVisitEditVersion:1})};
 await assert.rejects(openTravelerTest(host,createApiSource,'rehearsal'),/Unexpected test host/);
 await assert.rejects(openTravelerTest(host,createApiSource,'live'),/Unexpected traveler/);
});

test('travelers, age and multiple modes survive entry without a flight or hotel',()=>{
 const body=buildRequest(form,requestId);
 assert.equal(caseProblem(form,item),null);
 assert.deepEqual(prepareCase(body,item),input);
 assert.deepEqual(body.planning.mobility.modes,['walk','car']);
 assert.match(caseLabel(item),/3 سنوات/);
 assert.match(caseProblem({...form,childAges:[4]},item),/أعمار/);
 assert.match(caseProblem({...form,travelModes:['walk']},item),/وسائل/);
 assert.match(caseProblem({...form,arrival:'10:00'},item),/12:00/);
 for(const change of [{consent:false},{requestId:'other'},{planning:{...input.planning,basePlace:'hotel'}},
  {activityPreferences:{interests:['nature','nature'],childAges:[3]}},{originCountry:'other'}]){
  assert.throws(()=>prepareCase({...body,...change},item),{code:'OPERATOR_CASE_NOT_SENT'});
 }
});
test('local windows retain both endpoints and the budget is for the entire party',()=>{
 const window={scenario:{arrival:{earliest:'2027-02-02T12:00:00+01:00',latest:'2027-02-02T14:00:00+01:00'},
  departure:{earliest:'2027-02-06T16:00:00+01:00',latest:'2027-02-06T18:00:00+01:00'}}};
 assert.deepEqual(travelFields(window).map(field=>field.value),['12:00','14:00','16:00','18:00']);
 assert.match(travelProblem(form,window),/14:00/);
 const budget={scenario:{totalBudget:{amount:3500,currency:'SAR'}}};
 assert.match(travelProblem({budget:'1750'},budget),/3500/);
 assert.equal(travelProblem({budget:'٣٥٠٠'},budget),null);
});
test('recovery identifies this traveler destination and uses reads only',async()=>{
 const paths=[];
 const pending=await discoverPilot({operatorPilot:true,travelerCase:item,get:async path=>{
  paths.push(path);
  return {requestId,status:'unknown_outcome'};
 }});
 assert.equal(pending.destination,input.destination);
 assert.equal(pending.uncertain,true);
 assert.deepEqual(paths,['/itineraries/request-id','/itineraries/jobs/'+requestId]);
});
test('review preserves day eight, excludes foreign dates and displays the actual protected visit',()=>{
 const days=Array.from({length:9},(_,i)=>({date:'2027-03-'+(18+i),visits:[{title:'visit-'+(i+1),start:600}]}));
 const job={status:'unavailable',review:{reason:'missing_leg',days}};
 const view=calibrationOutcome(job,{input:{startDate:'2027-03-18',endDate:'2027-03-25'}});
 assert.match(view.reviewText,/visit-8/);
 assert.doesNotMatch(view.reviewText,/visit-9|مدريد/);
 const fixed={date:'2027-02-04',place:'Châtelet',start:840,duration:120};
 const paris=calibrationOutcome({status:'unavailable',review:{reason:'fixed_changed',days:[{date:fixed.date,visits:[]}]}},
  {input:{startDate:'2027-02-02',endDate:'2027-02-06',fixedAppointments:[fixed]}});
 assert.match(paris.reviewText,/Châtelet.*14:00.*16:00/);
 assert.doesNotMatch(paris.question,/برادو/);
});
