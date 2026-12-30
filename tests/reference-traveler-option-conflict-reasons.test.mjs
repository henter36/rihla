import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {projectTravelerAnswer} from '../server/reference-traveler-answer-projection.mjs';
import {deriveTravelerAnswerEdit} from '../server/reference-traveler-trip-edit.mjs';

const appointment={id:'fixed-1',title:'PRIVATE MUSEUM',place:'PRIVATE MUSEUM',date:'2027-06-01',zone:'Europe/Madrid',start:900,durationMinutes:60};
const base={destination:'PRIVATE CITY',origin:'PRIVATE HOME',startDate:'2027-06-01',endDate:'2027-06-02',
 travelers:{adults:1,children:0},planning:{zone:'Europe/Madrid'}};
const flight=(option,from,to)=>({...option,departure:'2027-06-01T'+from+':00+02:00',arrival:'2027-06-01T'+to+':00+02:00',durationMinutes:null});
function fixture({ownedAppointments=[],overlap=false}={}){
 const context={...base,ownedAppointments};
 const raw=syntheticTravelerAnswer({model:'synthetic-only',text:{format:{name:'rihla_traveler_answer_v1'}},input:JSON.stringify(context)});
 const answer=JSON.parse(raw.output[0].content[0].text);
 const [day]=answer.days,visit=day.schedule[0];
 const at=(title,start,end,durationMinutes=60)=>({...visit,kind:'activity',title,start,end,durationMinutes});
 const option=answer.outbound.recommended;
 answer.outbound={...answer.outbound,recommended:flight(option,'06:00','08:00'),
  alternatives:[flight(option,'09:30','11:30'),flight(option,'06:15','08:15'),flight(option,'13:30','15:30')]};
 answer.return=null;
 day.date='2027-06-01';day.zone='Europe/Madrid';
 day.schedule=[at('PRIVATE PARK','09:00','10:00'),...(overlap?[at('PRIVATE CAFE','09:30','10:30')]:[]),
  at('PRIVATE GARDEN','12:00','13:00'),at('PRIVATE MUSEUM','15:00','16:00')];
 answer.days=[day];
 return {projected:projectTravelerAnswer(answer,context),context};
}
function refusal({projected,context},index){
 const target=projected.view.outbound,command={kind:'select_travel',targetId:target.id,optionId:target.alternatives[index].id};
 try{deriveTravelerAnswerEdit(projected,context,command)}catch(error){return error}
 return null;
}
const visits=error=>error.conflicts.filter(f=>f.code==='SELECTED_TRAVEL_ACTIVITY_CONFLICT').map(f=>f.id);

test('a refused flight identifies every affected visit, and only those',()=>{
 const trip=fixture(),before=structuredClone(trip.projected);
 const error=refusal(trip,0);
 assert.equal(error.code,'REFERENCE_EDIT_WINDOW_CONFLICT');
 assert.deepEqual(visits(error),['day-1-entry-1']);
 assert.deepEqual(visits(refusal(trip,2)),['day-1-entry-1','day-1-entry-2','day-1-entry-3']);
 assert.equal(refusal(trip,1),null);
 assert.deepEqual(trip.projected,before);
});
test('an earlier unrelated conflict is not blamed on the new flight',()=>{
 const trip=fixture({overlap:true});
 assert.ok(trip.projected.review.conflicts.some(f=>f.code==='ENTRY_OVERLAP'));
 const {conflicts}=refusal(trip,0);
 assert.ok(conflicts.length>0);
 assert.ok(conflicts.every(f=>f.code!=='ENTRY_OVERLAP'));
});
test('a protected appointment is reported by ID, and no private text leaves in the error',()=>{
 const error=refusal(fixture({ownedAppointments:[appointment]}),2);
 assert.ok(error.conflicts.some(f=>f.code==='APPOINTMENT_TRAVEL_CONFLICT'&&f.id==='fixed-1'));
 for(const f of error.conflicts)assert.deepEqual(Object.keys(f),['code','id']);
 assert.doesNotMatch(JSON.stringify({...error,message:error.message}),/PRIVATE|2027/);
});
