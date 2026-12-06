import test from 'node:test';
import assert from 'node:assert/strict';
import {generationScheduleGate} from '../server/generation-schedule-gate.mjs';
const date='2027-01-02',stop={id:'a',title:'Park',place:'Valley',start:600,duration:30},record={id:'a',name:'Park',place:'Valley',status:'tentative_review_window',planningWindows:{[date]:{start:'09:00',end:'17:00'}},sourceReview:{eligibleDates:[date],excludedDates:[],conflicts:[]},issues:[]};
const run=(s=stop,r=record)=>generationScheduleGate({days:[{id:'d',date,activities:[s]}]},r?[r]:[]);
test('allocated visit window passes as tentative only and rejects changed identity or timing',()=>{
 assert.equal(run().reviewed,1);assert.equal(run().availabilityConfirmed,false);
 assert.equal(run({...stop,place:'Other'}).issues[0].code,'GENERATION_VISIT_IDENTITY_MISMATCH');
 assert.equal(run({...stop,start:1010}).issues[0].code,'GENERATION_VISIT_OUTSIDE_WINDOW');
 assert.equal(run(stop,null).canReviewRoute,false);
});
test('newly excluded date and missing date evidence block route review',()=>{
 assert.equal(run(stop,{...record,sourceReview:{...record.sourceReview,excludedDates:[date]}}).issues[0].code,'GENERATION_VISIT_EVIDENCE_CONFLICT');
 assert.equal(run(stop,{...record,planningWindows:{}}).issues[0].code,'GENERATION_VISIT_WINDOW_MISSING');
});
test('researched fixed sessions must retain the exact slot, private appointments remain intact',()=>{
 const fixed={...record,planningWindowBasis:'fixed_session',planningWindows:{[date]:{start:'10:00',end:'10:30'}}};
 assert.equal(run({...stop,fixed:true},fixed).reviewed,1);
 assert.equal(run({...stop,fixed:true,duration:20},fixed).issues[0].code,'GENERATION_FIXED_SESSION_CHANGED');
 assert.equal(run({...stop,id:'user-fixed-1',fixed:true},null).travelerSupplied,1);
 assert.equal(run({...stop,id:'manual-a',provenance:'user_added'},null).travelerSupplied,1);
});
