import test from 'node:test';
import assert from 'node:assert/strict';
import {visitReview,pendingTransfer} from '../mobile/ui/visit-edit-view.cjs';
import {recordedVisits} from '../mobile/scripts/recorded-visit.mjs';
import {calibrationTestClaims} from './helpers/traveler-calibration-cases.mjs';
import {conditionalMadrid} from './helpers/conditional-madrid.mjs';

function sample(){
 const {days,journey}=conditionalMadrid(calibrationTestClaims('MAD-SEV-CAL-04-20270122'));
 days[0].legs[0].fromId='d1:start';
 return {...journey,referencePlan:{days}};
}
function times({departAt,arriveAt}){return {departAt,arriveAt}}

test('transport review uses the two adjacent IDs, Madrid clocks and the actual protected window',()=>{
 const day=sample().referencePlan.days[1],backup=structuredClone(day);
 const [incoming,outgoing]=day.legs;
 const after={departAt:'2027-01-23T12:00:00Z',arriveAt:'2027-01-23T12:20:00Z'};
 const impact={legs:[
  {id:outgoing.id,changed:true,before:times(outgoing),after},
  {id:incoming.id,changed:false,before:times(incoming),after:times(incoming)}
 ]};
 const view=visitReview(day,day.visits[0].id,impact);
 assert.equal(view.transfers[0].previous,null);
 assert.match(view.transfers[0].current,/دون تغيير.*09:00.*10:00/);
 assert.match(view.transfers[1].previous,/قبل التعديل.*11:00.*11:20/);
 assert.match(view.transfers[1].current,/بعد التعديل.*13:00.*13:20/);
 assert.match(view.protectedTimes[0].text,/متحف برادو.*15:00.*16:00/);
 assert.deepEqual(day,backup);
});

test('a missing time is signalled only for a directly linked visit and cannot hide another candidate',()=>{
 const journey=sample(),days=journey.referencePlan.days;
 const [v,fixed]=days[1].visits;
 assert.equal(pendingTransfer(days[1],v.id),false);
 days[1].legs[1].arriveAt=null;
 assert.equal(pendingTransfer(days[1],v.id),true);
 const choices=recordedVisits(journey);
 assert.ok(!choices.some(c=>c.id===v.id||c.id===fixed.id));
 assert.ok(choices.some(c=>c.index===2));
 assert.equal(pendingTransfer(days[2],days[2].visits[0].id),false);
});

test('a flexible visit need not start on the quarter hour, even with under five minutes of slack',()=>{
 const journey=sample(),day=journey.referencePlan.days[1];
 day.visits[0].start=610;
 day.visits[0].openingStart=610;
 day.visits[0].openingEnd=671;
 const before=structuredClone(journey);
 const [choice]=recordedVisits(journey);
 assert.equal(choice.id,day.visits[0].id);
 assert.deepEqual(choice.starts,[611]);
 assert.deepEqual(journey,before);
});

test('the first flexible visit via the selected hotel can be previewed, never the protected visit',()=>{
 const journey=sample(),days=journey.referencePlan.days;
 const choices=recordedVisits(journey);
 assert.ok(choices.some(c=>c.id===days[0].visits[0].id));
 assert.ok(choices.every(c=>c.id!==days[1].visits[1].id));
});
