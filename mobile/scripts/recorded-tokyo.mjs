// Assertions for the private replay only. Never log a place, visit or file.
import assert from 'node:assert/strict';
import {clock} from '../ui/format.cjs';
import {cleanTitle} from '../ui/reference-plan-view.cjs';
import {excursionDay,localTime} from '../ui/excursion-route.cjs';
import {checkoutHotel} from '../ui/journey-stops.cjs';

const normalize=s=>s.replace(/[\u2066-\u2069]/gu,'').replace(/\s+/gu,' ').trim();
function checkEvent(day,rows){
 const event=day.visits.find(v=>v.kind==='event' && v.start===600 && v.durationMinutes===150);
 assert.ok(event && day.legs.some(l=>l.toId===event.id) && day.legs.some(l=>l.fromId===event.id));
 const i=rows.findIndex(r=>r.kind==='visit' && r.text.includes('فعالية مقترحة') && r.text.includes('10:00') && r.text.includes('12:30'));
 assert.ok(i>0 && rows[i-1].kind==='leg' && rows[i+1]?.kind==='leg');
 assert.ok(rows[i].text.includes('توفر التذاكر غير مؤكد'));
}
// The server resolves station identifiers. Check its explicit references
// and the visible order independently, without parsing a place name.
function checkStation(segment,before,after,approach,main,exit){
 assert.ok(before.toId===segment.id+':from' && after.fromId===segment.id+':to');
 const from=normalize(segment.fromPlace.name),to=normalize(segment.toPlace.name);
 assert.ok(from && to && approach.text.includes(from) && exit.text.includes(to));
 assert.ok(main.text.includes('من '+from+' إلى '+to));
}
function checkTrains(rows,day,segments){
 assert.deepEqual(rows.map(r=>r.kind),['leg','main','leg','visit','leg','visit','leg','main','leg']);
 assert.equal(day.legs.length,5);
 checkStation(segments[1],day.legs[0],day.legs[1],rows[0],rows[1],rows[2]);
 checkStation(segments[2],day.legs[3],day.legs[4],rows[6],rows[7],rows[8]);
 for(const [i,from,to] of [[0,'09:00','09:10'],[1,'09:15','10:10'],[3,'10:45','12:00'],[5,'13:15','14:00'],
  [6,'14:40','15:10'],[7,'15:30','16:25'],[8,'16:25','16:35']]){
  const line=rows[i].text;
  assert.ok(line.includes(from) && line.indexOf(to)>line.indexOf(from));
  if(rows[i].kind==='main')assert.ok(line.includes('توقيت تقديري') && line.includes('قطار'));
 }
}
// Count alone cannot distinguish a pause on the return from a label
// shown on the first departure. Match the two rows around each pause.
export function checkCheckoutRows(day,hotel,rows){
 const visits=new Set(day.visits.map(v=>v.id));
 const name=normalize(hotel.name);
 let index=0,stops=0;
 for(const [i,leg] of day.legs.entries()){
  const row=rows[index++];
  assert.ok(row?.kind==='leg');
  if(leg.toId===hotel.id){
   assert.ok(day.legs[i+1]?.fromId===hotel.id);
   assert.ok(row.text.includes('إلى '+name) && row.text.includes('توقف في '+name));
   const next=rows[index];
   assert.ok(next?.kind==='leg' && next.text.includes('من '+name));
   stops++;
  }
  if(visits.has(leg.toId))assert.ok(rows[index++]?.kind==='visit');
 }
 assert.ok(stops>0 && index===rows.length);
}
function checkCheckout(j,day,text,rows){
 const hotel=checkoutHotel(j,day);
 assert.ok(hotel && text.includes('مبيت الليلة السابقة') && text.includes(normalize(hotel.name)));
 checkCheckoutRows(day,hotel,rows);
 const stops=day.legs.filter(l=>l.toId===hotel.id);
 assert.ok(stops.length>0 && text.split('توقف في '+normalize(hotel.name)).length===stops.length+1);
 assert.ok(!text.includes('خيارات المبيت لهذه الليلة'));
}
function checkArrival(day,rows){
 const leg=day.legs[0];
 assert.ok(day.legs.length===1 && leg.durationMinutes===null && leg.departAt===null && leg.arriveAt===null);
 assert.ok(rows.length===1 && rows[0].text.includes('المدة غير محددة'));
 for(const part of ['وقت المغادرة غير محدد','وقت الوصول غير محدد'])assert.ok(rows[0].text.includes(part));
}
async function visibleRows(page,day){
 const rows=await page.locator('[data-testid^="schedule-"]').evaluateAll(nodes=>nodes.map(node=>({
  kind:node.dataset.testid.slice('schedule-'.length),text:node.innerText
 })));
 for(const row of rows)row.text=normalize(row.text);
 assert.equal(rows.filter(r=>r.kind==='leg').length,day.legs.length);
 const visits=rows.filter(r=>r.kind==='visit');
 assert.equal(visits.length,day.visits.length);
 for(const [i,v] of day.visits.entries()){
  assert.ok(visits[i].text.includes(normalize(cleanTitle(v.title))) && visits[i].text.includes(clock(v.start)));
 }
 return rows;
}
export async function tokyoDays(page,j,selectDay){
 const days=j.referencePlan.days,trip=excursionDay(j);
 assert.equal(days.length,8);
 assert.equal(days.flatMap(d=>d.visits).length,10);
 assert.equal(j.travelSegments.length,4);
 assert.ok(trip && days.some(d=>d.date==='2027-03-21'));
 assert.deepEqual(j.lodging.flatMap(g=>g.nights).sort(),days.slice(0,6).map(d=>d.date));
 assert.ok(localTime(j.travelSegments[0].arriveAt,days[0])?.minute===1020);
 assert.ok(localTime(j.travelSegments.at(-1).departAt,days[6])?.minute===1410);
 for(const [i,day] of days.entries()){
  await selectDay(i+1);
  const text=normalize(await page.locator('body').innerText());
  const rows=await visibleRows(page,day);
  if(day.date==='2027-03-21')checkEvent(day,rows);
  if(day===trip.day)checkTrains(rows,day,j.travelSegments);
  if(i===6)checkCheckout(j,day,text,rows);
  if(i===7)checkArrival(day,rows);
 }
}
