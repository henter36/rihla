import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {deriveTravelerAnswerEdit,replayTravelerAnswerEdit,travelerAnswerEditChoices} from '../server/reference-traveler-trip-edit.mjs';

const context={destination:'PRIVATE TEST',startDate:'2027-06-01',endDate:'2027-06-02',
 travelers:{adults:1,children:0},planning:{zone:'Europe/Madrid'},ownedAppointments:[]};
function fixture({zone='Europe/Madrid',unknown=false,sameClock=false,start='01:45',end='02:15'}={}){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format:{name:'rihla_traveler_answer_v1'}},input:JSON.stringify(context)});
 const answer=JSON.parse(raw.output[0].content[0].text);
 const [first,second]=answer.days;
 const entry=second.schedule[0];
 const finish=sameClock?'01:45':'2027-06-02T01:30:00+02:00';
 const duration=sameClock?30:120;
 first.schedule=[{...first.schedule[0],kind:'transport',title:'PRIVATE OVERNIGHT',place:null,mode:'train',
  start:sameClock?'01:15':'2027-06-01T23:30:00+02:00',
  end:unknown?null:finish,durationMinutes:unknown?null:duration}];
 second.zone=zone;
 second.schedule=[{...entry,start,end,durationMinutes:30}];
 second.optionalIdeas=[{...entry,title:'PRIVATE ALTERNATIVE',start:'01:15',end:'01:45',durationMinutes:30}];
 return projectTravelerAnswer(answer,context);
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
