// Private replay checks only. The caller suppresses errors and prints aggregate counts.
import assert from 'node:assert/strict';

const pauses=new Map([
 [4,['11:55','12:40','14:15','14:30','95 دقيقة']],
 [6,['10:40','11:00','13:30','14:30','150 دقيقة']]
]);
function verifyPause(day,number,hotel,text){
 const [depart,arrive,leave,end,duration]=pauses.get(number);
 const clock=new Intl.DateTimeFormat('en-GB',{timeZone:day.zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const local=t=>t?clock.format(new Date(t)):null;
 const index=day.legs.findIndex(l=>l.toId===hotel.id&&local(l.arriveAt)===arrive);
 assert.ok(index>=0);
 const incoming=day.legs[index],outgoing=day.legs[index+1];
 assert.ok(outgoing?.fromId===hotel.id);
 assert.ok(local(incoming.departAt)===depart&&local(outgoing.departAt)===leave&&local(outgoing.arriveAt)===end);
 let cursor=0;
 for(const part of [depart,arrive,'توقف في '+hotel.name,arrive,leave,duration,leave,end]){
  const offset=text.indexOf(part,cursor);
  assert.ok(offset>=0);
  cursor=offset+part.length;
 }
}
export async function capeTownDays(page,j,selectDay){
 const days=j.referencePlan.days;
 assert.equal(days.length,6);
 assert.equal(days.flatMap(day=>day.visits).length,11);
 assert.equal(j.lodging.flatMap(group=>group.nights).length,5);
 assert.equal(j.travelSegments.length,2);
 assert.ok(j.travelSegments.every(s=>s.departAt===null||s.arriveAt===null));
 for(const [i,day] of days.entries()){
  const n=i+1;
  await selectDay(n);
  const text=await page.locator('body').innerText();
  assert.ok(text.includes('خطة تحتاج استكمالًا'));
  const group=j.lodging.find(g=>g.nights.includes(days[Math.min(i,4)].date));
  const hotel=group.options.find(o=>o.id===group.chosenOptionId);
  if(n<6)assert.ok(group.options.every(o=>text.includes(o.name)));
  else assert.ok(!text.includes('خيارات المبيت لهذه الليلة'));
  if(pauses.has(n))verifyPause(day,n,hotel,text);
 }
}
