import test from 'node:test';
import assert from 'node:assert/strict';
import {retainModelTimingAudit} from '../server/generation-model-timing-audit.mjs';
import {scheduleFlexibleCards} from '../server/research-scheduling.mjs';
const date='2027-01-04';
const card={id:'a',name:'Museum',place:'Museum',calendar:{type:'daily',eligibleDates:[date],openingStart:'09:00',openingEnd:'17:00',visitMinutes:60,warnings:[]}};
const days=()=>[{date,start:540,end:1020,activities:[]}];
const measure=(hints)=>scheduleFlexibleCards([card],days(),{modelScheduleHints:hints,measureModelTiming:true}).timingComparison;
test('model timing measurement distinguishes adoption, coincidental match, no match and no proposal',()=>{
 const hint=start=>new Map([['a',{date,start}]]);
 assert.deepEqual(measure(hint(660)),{revision:1,retained:1,considered:1,baselineMatched:0,finalMatched:1,adopted:true});
 assert.deepEqual(measure(hint(540)),{revision:1,retained:1,considered:1,baselineMatched:1,finalMatched:1,adopted:false});
 assert.deepEqual(measure(hint(1000)),{revision:1,retained:1,considered:1,baselineMatched:0,finalMatched:0,adopted:false});
 assert.deepEqual(measure(new Map()),{revision:1,retained:0,considered:0,baselineMatched:0,finalMatched:0,adopted:false});
 assert.equal(scheduleFlexibleCards([card],days()).timingComparison,undefined);
});
test('timing audit projects counts only and rejects inconsistent measurement without losing the draft',()=>{
 const valid={revision:1,retained:3,considered:2,baselineMatched:0,finalMatched:1,adopted:true};
 assert.deepEqual(retainModelTimingAudit({...valid,privateText:'not retained'}),valid);
 for(const invalid of [{...valid,considered:4},{...valid,finalMatched:3},{...valid,adopted:false},{...valid,baselineMatched:2},{...valid,retained:-1},null]){
  assert.deepEqual(retainModelTimingAudit(invalid),{status:'diagnostic_unavailable',code:'MODEL_TIMING_AUDIT_INVALID'});
 }
});
