import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {deriveTravelerAnswerEdit,replayTravelerAnswerEdit,travelerAnswerEditChoices} from '../server/reference-traveler-trip-edit.mjs';

const context={destination:'PRIVATE TEST',startDate:'2027-06-01',endDate:'2027-06-02',
 travelers:{adults:1,children:0},planning:{zone:'Europe/Madrid'},ownedAppointments:[]};
function fixture({zone='Europe/Madrid',unknown=false,sameClock=false,start='01:45',end='02:15',
 tripContext=context,travelStart='2027-06-01T23:30:00+02:00',travelEnd='2027-06-02T01:30:00+02:00'}={}){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format:{name:'rihla_traveler_answer_v1'}},input:JSON.stringify(tripContext)});
 const answer=JSON.parse(raw.output[0].content[0].text);
 const [first,second]=answer.days;
 const entry=second.schedule[0];
 const finish=sameClock?'01:45':travelEnd;
 const duration=sameClock?30:120;
 first.schedule=[{...first.schedule[0],kind:'transport',title:'PRIVATE OVERNIGHT',place:null,mode:'train',
  start:sameClock?'01:15':travelStart,
  end:unknown?null:finish,durationMinutes:unknown?null:duration}];
 second.zone=zone;
 second.schedule=[{...entry,start,end,durationMinutes:30}];
 second.optionalIdeas=[{...entry,title:'PRIVATE ALTERNATIVE',start:'01:15',end:'01:45',durationMinutes:30}];
 return projectTravelerAnswer(answer,tripContext);
}
const time=proposedStart=>({activityId:'day-2-entry-1',proposedStart});
const replace={kind:'replace_activity',activityId:'day-2-entry-1',optionId:'day-2-idea-1'};
test('a new edit cannot overlap a known overnight entry on another day',()=>{
 const projected=fixture();
 assert.deepEqual(projected.review.conflicts,[]);
 assert.throws(()=>deriveTravelerAnswerEdit(projected,context,time(75)),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
});
test('an offered replacement cannot overlap a known overnight entry on another day',()=>{
 const projected=fixture();
 assert.throws(()=>deriveTravelerAnswerEdit(projected,context,replace),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
});
test('known end boundary and unknown previous end do not block a valid edit',()=>{
 const projected=fixture();
 const boundary=deriveTravelerAnswerEdit(projected,context,time(90)).changed;
 assert.equal(boundary.view.days[1].schedule[0].start,'01:30');
 const unknown=fixture({unknown:true});
 assert.equal(deriveTravelerAnswerEdit(unknown,context,time(75)).changed.view.days[1].schedule[0].start,'01:15');
 assert.equal(deriveTravelerAnswerEdit(unknown,context,replace).changed.view.days[1].schedule[0].title,'PRIVATE ALTERNATIVE');
 // The same pair of local clock labels on the previous date is not an overlap.
 assert.equal(deriveTravelerAnswerEdit(fixture({sameClock:true}),context,time(75)).changed.view.days[1].schedule[0].start,'01:15');
});
test('compare cross-day entries as absolute time, not wall clock strings',()=>{
 const london=fixture({zone:'Europe/London'});
 // The other entry ends at 00:30 local London time, so 01:15 is feasible.
 assert.equal(deriveTravelerAnswerEdit(london,context,time(75)).changed.view.days[1].schedule[0].start,'01:15');
 assert.throws(()=>deriveTravelerAnswerEdit(london,context,time(15)),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
});
test('already recorded edits replay without new retrospective validation',()=>{
 const projected=fixture();
 assert.equal(replayTravelerAnswerEdit(projected,context,time(75)).changed.view.days[1].schedule[0].start,'01:15');
 assert.equal(replayTravelerAnswerEdit(projected,context,replace).changed.view.days[1].schedule[0].title,'PRIVATE ALTERNATIVE');
});
test('the suggested edit list hides only the conflicting shift',()=>{
 const projected=fixture({start:'01:40',end:'02:10'});
 const choices=travelerAnswerEditChoices(projected,context).filter(c=>c.id==='day-2-entry-1');
 assert.deepEqual(choices.map(c=>c.delta),[15]);
});
test('unresolved invalid calendar date or offset cannot become a proven cross-day conflict',()=>{
 const tripContext={...context,startDate:'2027-02-28',endDate:'2027-03-01'};
 for(const [travelStart,travelEnd] of [
  ['2027-02-29T00:30:00+01:00','2027-02-29T01:30:00+01:00'],
  ['2027-03-01T14:30:00+15:00','2027-03-01T15:30:00+15:00']
 ]){
  const projected=fixture({tripContext,travelStart,travelEnd});
  assert.deepEqual(projected.review.conflicts,[]);
  assert.ok(projected.review.unresolved.some(f=>f.id==='day-1-entry-1'&&f.code==='ENTRY_TIMING_UNRESOLVED'));
  assert.equal(deriveTravelerAnswerEdit(projected,tripContext,time(45)).changed.view.days[1].schedule[0].start,'00:45');
  assert.equal(deriveTravelerAnswerEdit(projected,tripContext,replace).changed.view.days[1].schedule[0].title,'PRIVATE ALTERNATIVE');
 }
});
test('westward local date reversal uses the flight arrival instant, not the written dates',()=>{
 const answer=structuredClone(fixture({start:'19:15',end:'19:45'}).original);
 const [first,second]=answer.days;
 first.date='2027-06-02';first.zone='Asia/Tokyo';
 second.date='2027-06-01';second.zone='America/Los_Angeles';
 Object.assign(first.schedule[0],{mode:'flight',start:'2027-06-02T00:00:00+09:00',
  end:'2027-06-01T19:00:00-07:00',durationMinutes:660});
 Object.assign(second.optionalIdeas[0],{start:'18:45',end:'19:15'});
 const projected=projectTravelerAnswer(answer,context);
 assert.deepEqual(projected.review.conflicts,[]);
 assert.throws(()=>deriveTravelerAnswerEdit(projected,context,time(1125)),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 assert.throws(()=>deriveTravelerAnswerEdit(projected,context,replace),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 assert.equal(deriveTravelerAnswerEdit(projected,context,time(1140)).changed.view.days[1].schedule[0].start,'19:00');
});
