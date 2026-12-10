import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleFlexibleCards} from '../server/research-scheduling.mjs';

const dates=['2027-01-04','2027-01-05'];
function card(id,eligibleDates=dates){
 return {id,name:'Museum '+id,place:'Museum '+id,calendar:{type:'range',eligibleDates,openingStart:'09:00',openingEnd:'17:00',visitMinutes:60,warnings:[]}};
}
function days(){
 return dates.map((date,i)=>({id:'d'+i,date,start:540,end:1020,activities:[]}));
}
function fixed(){
 return {id:'fixed',title:'Appointment',place:'Station',start:720,duration:60,earliest:720,latest:780,fixed:true};
}
test('model timing hint can select a later valid time, without moving a fixed appointment',()=>{
 const d=days();d[0].activities.push(fixed());
 const r=scheduleFlexibleCards([card('a',[dates[0]])],d,{gapMinutes:30,modelScheduleHints:new Map([['a',{date:dates[0],start:840}]])});
 assert.equal(r.strategy,'model_schedule_hint');
 assert.deepEqual(d[0].activities,[fixed(),{id:'a',title:'Museum a',place:'Museum a',start:840,duration:60,earliest:540,latest:1020,fixed:false}]);
});
test('model hint cannot override date, opening window or fixed appointment',()=>{
 for(const hint of [{date:dates[1],start:840},{date:dates[0],start:730},{date:dates[0],start:1000}]){
  const d=days();d[0].activities.push(fixed());
  const r=scheduleFlexibleCards([card('a',[dates[0]])],d,{gapMinutes:30,modelScheduleHints:new Map([['a',hint]])});
  assert.notEqual(r.strategy,'model_schedule_hint');
  assert.equal(d[0].activities.find(a=>a.id==='a').start,540);
  assert.deepEqual(d[0].activities.find(a=>a.id==='fixed'),fixed());
  assert.equal(d[1].activities.length,0);
 }
});
test('model schedule cannot sacrifice day coverage or drop a candidate to honor a hint',()=>{
 const d=days();
 const r=scheduleFlexibleCards([card('a'),card('b')],d,{modelScheduleHints:new Map([['a',{date:dates[0],start:600}],['b',{date:dates[0],start:720}]])});
 assert.notEqual(r.strategy,'model_schedule_hint');
 assert.equal(r.scheduledIds.length,2);
 assert.equal(r.daysCovered,2);
});
test('unknown and malformed timing hints leave the legacy allocation unchanged',()=>{
 const a=days(),b=days(),cards=[card('a'),card('b')];
 const baseline=scheduleFlexibleCards(cards,a);
 const proposed=scheduleFlexibleCards(cards,b,{modelScheduleHints:new Map([['unknown',{date:dates[0],start:600}],['a',{date:dates[0],start:'600'}]])});
 assert.deepEqual(proposed,baseline);
 assert.deepEqual(b,a);
});

test('model timing cannot force an activity rejected by the traveler policy',()=>{
 const d=days();
 const policy={decisions:new Map([['a',{eligible:true,score:0,tags:[]}]]),dayReason:(_day,_card,a)=>a.start===840?'FIXTURE_PREFERENCE_CONFLICT':null};
 const r=scheduleFlexibleCards([card('a',[dates[0]])],d,{policy,modelScheduleHints:new Map([['a',{date:dates[0],start:840}]])});
 assert.notEqual(r.strategy,'model_schedule_hint');
 assert.equal(d[0].activities[0].start,540);
});
test('model timing cannot treat a missing geographic pair as a shorter route',()=>{
 const d=days();
 const points=new Map([['a',{latitude:40,longitude:3}],['b',{latitude:40,longitude:4}],['fixed',{latitude:40,longitude:5}]]);
 d[0].activities.push(fixed());
 const r=scheduleFlexibleCards([card('a',[dates[0]]),card('b')],d,{geographicHints:points,gapMinutes:30,modelScheduleHints:new Map([['a',{date:dates[0],start:840}],['b',{date:dates[0],start:540}]])});
 assert.equal(r.daysCovered,2);
 assert.equal(r.geography.knownPairCount,1);
 assert.deepEqual(d[0].activities.find(a=>a.id==='fixed'),fixed());
});
