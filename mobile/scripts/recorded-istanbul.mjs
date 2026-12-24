// Verify the visible schedule against the pinned response on all three reads.
// Report only aggregate counts. Synthetic recordings can have fewer options.
import assert from 'node:assert/strict';
import {clock} from '../ui/format.cjs';
import {cleanTitle} from '../ui/reference-plan-view.cjs';

const normalize=s=>s.replace(/[\u2066-\u2069]/gu,'').replace(/\s+/gu,' ').trim();
async function schedule(page,day){
 const visits=await page.getByTestId('schedule-visit').allInnerTexts();
 assert.equal(visits.length,day.visits.length);
 assert.equal(await page.getByTestId('schedule-leg').count(),day.legs.length);
 for(const [i,v] of day.visits.entries()){
  const text=normalize(visits[i]);
  assert.ok(text.includes(normalize(cleanTitle(v.title))) && text.includes(clock(v.start)));
 }
}
function checkStay(j,day,text){
 const group=j.lodging.find(g=>g.nights.includes(day.date));
 if(group){
  assert.ok(text.includes('خيارات المبيت لهذه الليلة'));
  for(const option of group.options)assert.ok(text.includes(normalize(option.name)));
  return;
 }
 // A return en route is shown in the timeline, even with no checkout binding.
 const previous=j.referencePlan.days.at(-2);
 const stay=j.lodging.find(g=>g.nights.includes(previous.date));
 const hotel=stay.options.find(o=>o.id===stay.chosenOptionId);
 assert.ok(hotel && !text.includes('خيارات المبيت لهذه الليلة'));
 assert.ok(day.legs.at(-2)?.toId===hotel.id && day.legs.at(-1)?.fromId===hotel.id);
 assert.ok(text.includes('توقف في '+normalize(hotel.name)));
}
export async function istanbulDays(page,j,selectDay){
 const days=j.referencePlan.days;
 assert.equal(days.length,3);
 assert.equal(j.travelSegments.length,2);
 assert.deepEqual(j.lodging.flatMap(g=>g.nights).sort(),days.slice(0,2).map(d=>d.date));
 let alternatives=0;
 for(const [i,day] of days.entries()){
  await selectDay(i+1);
  const text=normalize(await page.locator('body').innerText());
  assert.ok(text.includes('إجمالي تكلفة الرحلة غير محسوم'));
  await schedule(page,day);
  checkStay(j,day,text);
  alternatives+=text.split('بديل · ').length-1;
 }
 assert.equal(alternatives,j.travelSegments.flatMap(s=>s.alternatives).length);
 return {alternatives,hotelOptions:j.lodging.flatMap(g=>g.options).length,
  visits:days.flatMap(d=>d.visits).length,checkoutUnchanged:true,totalUnresolved:true};
}
