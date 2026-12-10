import test from 'node:test';
import assert from 'node:assert/strict';
import {auditPrimaryCandidateDisposition} from '../server/research-candidate-disposition.mjs';
import {assembleItinerary,normalizeGeneration} from '../server/itinerary-planner.mjs';
const date='2026-12-22';
const input=normalizeGeneration({requestId:'11111111-1111-4111-8111-111111111111',destination:'Madrid',startDate:date,endDate:date,planning:{basePlace:'Hotel',zone:'Europe/Madrid',mode:'walk',start:540,end:1200},fixedAppointments:[{date,title:'Protected booking',place:'Hotel',start:720,duration:60}],consent:true},{now:Date.parse('2026-12-01')});
const card=(id,name,minutes)=>({id,name,place:name+' venue',status:'tentative_review_window',issues:[],planningVisitMinutes:minutes,planningWindows:{[date]:{start:'09:00',end:'17:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},fields:[]});
const records=[card('activity-1','Museum',60),card('activity-2','Market',600)];
const selected=(i)=>({index:i,disposition:'selected_for_review',candidateId:'activity-'+(i+1),evidenceId:'e'+(i+1)});
const checkpoint={cards:records,generatedCandidates:3,candidateTrace:[selected(0),selected(1),{index:2,disposition:'not_selected',reason:'EVIDENCE_BLOCK_MISSING'}]};
test('actual assembler accounts for scheduled, withheld and unattributed primary candidates without counting bookings',()=>{
 const result={activities:records,preview:{trip:{days:[]}}},preview=assembleItinerary(input,result);
 const audit=auditPrimaryCandidateDisposition(checkpoint,result,preview);
 assert.equal(audit.generatedCandidates,3);
 assert.equal(audit.scheduledTentative,1);
 assert.equal(audit.unaccounted,0);
 assert.deepEqual(audit.rows.map(r=>r.finalDisposition),['scheduled_tentative','withheld','not_selected']);
 assert.equal(audit.availabilityConfirmed,false);
 const booking=preview.trip.days[0].activities.find(a=>a.id==='user-fixed-1');
 assert.equal(booking.start,720);assert.equal(booking.duration,60);
});
test('missing downstream record is explicitly unaccounted instead of invalid',()=>{
 const audit=auditPrimaryCandidateDisposition(checkpoint,{activities:[records[0]]},{trip:{days:[{activities:[{id:'activity-1'}]}]},withheld:[]});
 assert.equal(audit.unaccounted,1);
 assert.equal(audit.rows[1].finalReason,'REVIEW_RECORD_MISSING');
 assert.equal(auditPrimaryCandidateDisposition({},null,null).generatedCandidates,null);
});
