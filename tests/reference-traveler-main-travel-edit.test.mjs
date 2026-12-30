import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {deriveTravelerAnswerEdit,replayTravelerAnswerEdit,travelerAnswerEditChoices} from '../server/reference-traveler-trip-edit.mjs';

const context={origin:'PRIVATE A',destination:'PRIVATE B',startDate:'2027-02-28',endDate:'2027-03-01',
 travelers:{adults:1,children:0},planning:{zone:'Europe/Madrid'},ownedAppointments:[]};
function fixture(departure,arrival,tripContext=context){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format:{name:'rihla_traveler_answer_v1'}},input:JSON.stringify(tripContext)});
 const answer=JSON.parse(raw.output[0].content[0].text);
 Object.assign(answer.outbound.recommended,{departure,arrival,durationMinutes:null});
 const day=answer.days[1],entry=day.schedule[0];
 Object.assign(entry,{start:'11:15',end:'11:45',durationMinutes:30});
 day.optionalIdeas=[{...entry,title:'PRIVATE IDEA',start:'10:30',end:'11:00'}];
 return projectTravelerAnswer(answer,tripContext);
}
const shift={activityId:'day-2-entry-1',proposedStart:630};
const replace={kind:'replace_activity',activityId:'day-2-entry-1',optionId:'day-2-idea-1'};
test('unresolved main travel cannot create a proven conflict for a new or reopened edit',()=>{
 for(const [departure,arrival] of [
  ['2027-02-29T09:00:00+01:00','2027-02-29T11:00:00+01:00'],
  ['2027-03-01T23:00:00+15:00','2027-03-02T01:00:00+15:00'],
  [null,null]
 ]){
  const p=fixture(departure,arrival),before=structuredClone(p);
  assert.ok(p.review.unresolved.some(f=>f.code==='TRAVEL_TIMING_UNRESOLVED'&&f.id==='outbound'));
  assert.deepEqual(p.review.conflicts,[]);
  for(const command of [shift,replace]){
   const changed=deriveTravelerAnswerEdit(p,context,command).changed;
   assert.equal(changed.view.days[1].schedule[0].start,'10:30');
   assert.deepEqual(replayTravelerAnswerEdit(p,context,command).changed,changed);
   assert.equal(changed.original.outbound.recommended.departure,departure);
   assert.equal(changed.original.outbound.recommended.arrival,arrival);
  }
  assert.deepEqual(p,before);
  assert.ok(travelerAnswerEditChoices(p,context).some(item=>item.id===shift.activityId&&item.delta===-15));
 }
});
test('real main travel overlap still refuses both kinds of edit, with an exact end boundary',()=>{
 const p=fixture('2027-03-01T09:00:00+01:00','2027-03-01T11:00:00+01:00');
 for(const command of [shift,replace])assert.throws(()=>deriveTravelerAnswerEdit(p,context,command),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
 const boundary={...shift,proposedStart:660},changed=deriveTravelerAnswerEdit(p,context,boundary).changed;
 assert.equal(changed.view.days[1].schedule[0].start,'11:00');
 assert.deepEqual(replayTravelerAnswerEdit(p,context,boundary).changed,changed);
});
test('an unresolved main segment does not weaken an independent protected appointment',()=>{
 const ctx={...context,ownedAppointments:[{id:'fixed',title:'FIXED',place:'FIXED',date:'2027-03-01',zone:'Europe/Madrid',start:630,durationMinutes:30}]};
 const p=fixture('2027-02-29T09:00:00+01:00','2027-02-29T11:00:00+01:00');
 // The protected appointment is absent from the original; its trusted
 // context still blocks an otherwise flexible visit from moving into it.
 const current=projectTravelerAnswer(p.original,ctx);
 for(const command of [shift,replace])assert.throws(()=>deriveTravelerAnswerEdit(current,ctx,command),{code:'REFERENCE_EDIT_WINDOW_CONFLICT'});
});
