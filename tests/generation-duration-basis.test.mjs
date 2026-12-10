import test from 'node:test';
import assert from 'node:assert/strict';
import {initialActivityDurationBasis} from '../server/generation-duration-basis.mjs';
const day={date:'2026-12-22'};
const stop={id:'activity-1',title:'Museum',place:'Museum A',start:600,duration:60,fixed:false};
const record={id:stop.id,name:stop.title,place:stop.place,status:'tentative_review_window',issues:[],planningVisitMinutes:60,planningVisitEstimate:{basis:'model_visit_estimate',minutes:60,reason:'Self-guided visit'},sourceReview:{conflicts:[]}};
test('duration basis distinguishes an eligible model estimate from a number alone',()=>{
 assert.equal(initialActivityDurationBasis(stop,day,{record}),'model_estimate');
 assert.equal(initialActivityDurationBasis({...stop,start:660},day,{record}),'model_estimate');
 assert.equal(initialActivityDurationBasis({...stop,duration:75},day,{record}),undefined);
 const {planningVisitEstimate,...numberOnly}=record;
 assert.equal(initialActivityDurationBasis(stop,day,{record:numberOnly}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{record:{...record,place:'Other'}}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{record:{...record,issues:['CONFLICT']}}),undefined);
 assert.equal(initialActivityDurationBasis({...stop,fixed:true},day,{record}),undefined);
});
test('trusted traveler duration is not inferred from an identifier, fixed flag or booking',()=>{
 assert.equal(initialActivityDurationBasis(stop,day,{travelerAppointments:[stop]}),'traveler');
 assert.equal(initialActivityDurationBasis({...stop,id:'user-fixed-1',fixed:true},day),undefined);
 assert.equal(initialActivityDurationBasis({...stop,bookingKey:'booking'},day,{travelerAppointments:[stop],record}),undefined);
 assert.equal(initialActivityDurationBasis(stop,day,{travelerAppointments:[{...stop,duration:75}]}),undefined);
 assert.equal(initialActivityDurationBasis({...stop,fixed:true},day,{record:{...record,planningVisitEstimate:undefined,planningWindowBasis:'fixed_session'}}),undefined);
});
