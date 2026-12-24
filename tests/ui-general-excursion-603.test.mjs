import test from 'node:test';
import assert from 'node:assert/strict';
import {wholePlan,cityStops,journeyRows} from '../mobile/ui/whole-journey.cjs';
import {reviewedChange} from '../mobile/ui/visit-readback.cjs';

const day={id:'d',date:'2027-04-12',zone:'Europe/Madrid',city:'طليطلة'};
const visit={id:'v',kind:'place',protectedActivityId:null,start:600,durationMinutes:45};
const legs=[['d:start','v'],['v','d:end']].map(([fromId,toId],i)=>({id:'leg'+i,
 fromId,toId,mode:'walk',durationMinutes:10,departAt:null,arriveAt:null}));
function example(){
 const base={id:'a',zone:day.zone,city:'مدريد',arrivalDate:'2027-04-11',departureDate:'2027-04-13'};
 const away={id:'b',zone:day.zone,city:day.city,arrivalDate:day.date,departureDate:day.date};
 return structuredClone({id:'trip',revision:2,kind:'private_reference_trip',journey:{
  version:'synthetic-rehearsal',bookingExecuted:false,estimatedTotalCost:null,windows:{},pendingTravelDates:[],
  stops:[base,away],outbound:{stopId:'a',segment:null},return:{stopId:'a',segment:null},
  intercity:[{role:'intercity',fromStopId:'a',toStopId:'b'},{role:'intercity',fromStopId:'b',toStopId:'a'}],
  dayBindings:[{dayId:'d',stopId:'b',lodgingGroupId:'stay'}],
  lodging:[{id:'stay',stopId:'a',chosenOptionId:null,nights:[day.date],options:[]}],
  referencePlan:{strategy:'reference_model',readiness:'conditional',days:[{...day,legs,visits:[visit]}]}}});
}
function rehearsal(t){
 const key='EXPO_PUBLIC_RIHLA_APP_MODE',before=process.env[key];
 process.env[key]='traveler-general-rehearsal';
 t.after(()=>{if(before===undefined)delete process.env[key];else process.env[key]=before});
}
test('show both excursion segments and keep the night at the base, reject a broken return',t=>{
 rehearsal(t);
 const model=example(),j=model.journey;
 assert.equal(wholePlan(model),j.referencePlan);
 const titles=journeyRows(j,'d').map(row=>row.title);
 assert.ok(titles.includes('من مدريد إلى طليطلة'));
 assert.ok(titles.includes('من طليطلة إلى مدريد'));
 assert.ok(titles.includes('المبيت بعد العودة إلى مدريد'));
 assert.equal(cityStops(j)[0].overnightCity,'مدريد');
 j.intercity[1].toStopId='b';
 assert.equal(wholePlan(model),null);
});
test('unknown clocks and gap stay null on V4 review, invented clock fails closed',t=>{
 rehearsal(t);
 const model=example();
 const command={tripId:'trip',baseRevision:2,activityId:'v',proposedStart:615};
 const impact={dayId:'d',previousStart:600,proposedStart:615,proposedEnd:660,gapMinutes:null,
  legs:legs.map(l=>({id:l.id,mode:l.mode,durationMinutes:l.durationMinutes,changed:false,
   before:{departAt:null,arriveAt:null},after:{departAt:null,arriveAt:null}}))};
 const preview={...command,status:'visit_edit_preview',bookingExecuted:false,previewFingerprint:'a'.repeat(64),impact};
 const result=reviewedChange(model,command,preview);
 assert.deepEqual(result.journey.referencePlan.days[0].legs,legs);
 assert.equal(result.journey.referencePlan.days[0].visits[0].start,615);
 assert.equal(model.journey.referencePlan.days[0].visits[0].start,600);
 impact.legs[0].after.arriveAt='2027-04-12T10:00:00+02:00';
 assert.equal(reviewedChange(model,command,preview),null);
});

import {displayDays} from '../mobile/scripts/general-display-endpoints.mjs';
test('unordered day/leg mapping preserves all original claims and rejects missing, duplicate or foreign endpoints',()=>{
 const original=[{id:'d',legs:[{...legs[0],fromId:'start'},{...legs[1],toId:'end'}]}];
 const copy=structuredClone(original);
 const rows=legs.map(l=>({dayId:'d',legId:l.id,fromId:l.fromId,toId:l.toId})).reverse();
 assert.deepEqual(displayDays(original,rows),[{id:'d',legs}]);
 assert.deepEqual(original,copy);
 assert.throws(()=>displayDays(original,rows.slice(1)));
 assert.throws(()=>displayDays(original,[...rows,rows[0]]));
 assert.throws(()=>displayDays(original,[rows[0],{...rows[1],dayId:'foreign'}]));
});

import {destinationState,suggestions} from '../mobile/ui/destination-choice.cjs';
test('traveler can specify an ordered return but not an adjacent duplicate',t=>{
 rehearsal(t);
 const value='مدريد، طليطلة، مدريد';
 assert.equal(destinationState([],value,true).value,value);
 assert.ok(destinationState(['مدريد'],'Madrid',true).error);
 assert.ok(suggestions(['مدريد','طليطلة'],'mad').includes('مدريد'));
});
