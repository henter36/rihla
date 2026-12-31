import test from 'node:test';
import assert from 'node:assert/strict';
import {answerSummary} from '../mobile/scripts/traveler-answer-session.mjs';
import views from '../mobile/ui/view-models.cjs';

const saved=answerSummary({id:'one',requestId:'request',revision:2,view:{stops:[],days:[]}});
const show=(...trips)=>views.tripsView({trips:{trips},today:'2026-12-30'});
const summary=(startDate,endDate)=>show({...saved,startDate,endDate}).focus;

test('saved native draft displays actual state without inventing progress or dates',()=>{
 const card=summary(null,null);
 assert.equal(card.meta,'تواريخ السفر غير محددة');
 assert.equal(card.countdown,null);
 assert.deepEqual(card.stages.map(s=>s.caption),['مسودة محفوظة · لم تُعتمد']);
 assert.equal(saved.stages.plan.done,null);
 assert.equal(saved.stages.plan.total,null);
});

test('saved summary retains either boundary and distinguishes years and single days',()=>{
 const a='2026-12-31',b='2027-01-01';
 assert.equal(summary(a,null).meta,'البداية 31 ديسمبر 2026 · النهاية غير محددة');
 assert.equal(summary(null,b).meta,'البداية غير محددة · النهاية 1 يناير 2027');
 assert.equal(summary(a,b).meta,'31 ديسمبر 2026 – 1 يناير 2027 · يومان');
 assert.equal(summary(b,b).meta,'1 يناير 2027 · يوم واحد');
 assert.equal(summary(b,'2027-01-02').meta,'1 – 2 يناير 2027 · يومان');
});

test('secondary private card keeps tentative status alongside transfer warning',()=>{
 const other={...saved,id:'two',proposedDates:true,readiness:'draft',endDate:'2027-01-01'};
 const {others}=show({...saved,startDate:'2026-12-31'},other);
 assert.equal(others[0].tag,'فترة مقترحة');
 assert.equal(others[0].subtitle,'البداية غير محددة · النهاية 1 يناير 2027 · مسودة · فيها انتقال غير متحقق');
});
