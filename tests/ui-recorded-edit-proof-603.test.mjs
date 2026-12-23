import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {recordedExpectation,matchesRecordedEdit} from '../mobile/scripts/recorded-edit-proof.mjs';

const {saved}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-whole-journey-v2.json',import.meta.url),'utf8'));
const day=saved.journey.referencePlan.days[1];
const id=day.visits[0].id;
const approval={activityId:id,baseRevision:saved.revision,proposedStart:615,previewFingerprint:'a'.repeat(64)};
const legs=day.legs.map(({id,mode,durationMinutes,departAt,arriveAt})=>({
 id,mode,durationMinutes,before:{departAt,arriveAt},after:{departAt,arriveAt},changed:false
}));
const moved={departAt:'2026-12-23T16:15:00+01:00',arriveAt:'2026-12-23T17:15:00+01:00'};
Object.assign(legs[1],{after:moved,changed:true});
const preview={...approval,tripId:saved.id,status:'visit_edit_preview',bookingExecuted:false,
 impact:{dayId:day.id,previousStart:600,proposedStart:615,proposedEnd:975,gapMinutes:0,legs}};
const choice={index:1,id,start:615,preview};
const screen=`من 10:00 إلى 10:15، وتنتهي الزيارة 16:15.
أوقات التنقل بالتوقيت المحلي
الانتقال إلى الزيارة
دون تغيير · المغادرة 09:00 · الوصول 10:00
الانتقال بعدها
قبل التعديل · المغادرة 16:00 · الوصول 17:00
بعد التعديل · المغادرة 16:15 · الوصول 17:15`;

test('a different visit, missing clock or stale time cannot authorize the replay check',()=>{
 for(const text of [screen.replace('17:15','17:45'),screen.replace('قبل التعديل',''),screen.replace('10:15','10:30')]){
  assert.throws(()=>recordedExpectation(saved,choice,text),/Incomplete visit preview/);
 }
 assert.throws(()=>recordedExpectation(saved,{...choice,id:'other'},screen),/Unexpected visit preview/);
 assert.throws(()=>recordedExpectation(saved,{...choice,index:0},screen),/Unexpected visit preview/);
});
test('approval and the full readback must match the preview, including both adjacent clocks',()=>{
 const before=structuredClone(saved);
 const expected=recordedExpectation(saved,choice,screen);
 const after=structuredClone(saved);
 after.revision++;
 const edited=after.journey.referencePlan.days[1];
 edited.visits[0].start=615;
 Object.assign(edited.legs[1],moved);
 assert.ok(matchesRecordedEdit(expected,approval,after));
 assert.equal(matchesRecordedEdit(expected,approval,null),false);
 assert.equal(matchesRecordedEdit(expected,{...approval,previewFingerprint:'b'.repeat(64)},after),false);
 for(const mutate of [
  m=>{m.revision++},
  m=>{m.journey.lodging.pop()},
  m=>{m.journey.referencePlan.days[1].legs[0].departAt=null},
  m=>Object.assign(m.journey.referencePlan.days[1].legs[1],{
   departAt:'2026-12-23T16:45:00+01:00',arriveAt:'2026-12-23T17:45:00+01:00'})
 ]){
  const wrong=structuredClone(after);
  mutate(wrong);
  assert.equal(matchesRecordedEdit(expected,approval,wrong),false);
 }
 assert.deepEqual(saved,before);
});
