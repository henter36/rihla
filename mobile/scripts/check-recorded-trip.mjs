// Local CAL-04 copy only. The caller suppresses browser errors (which may
// contain private text). Return counts and booleans, never itinerary data.
import assert from 'node:assert/strict';
import {isDeepStrictEqual as same} from 'node:util';
import {openLocalWeb,bindSession,copyProof,selectTravelerCase} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';
import {flexibleVisit,previewVisit} from '../ui/visit-window.cjs';
import {clock} from '../ui/format.cjs';

function checkJourney(j){
 const days=j.referencePlan.days;
 assert.equal(days.length,4);
 assert.equal(days.flatMap(day=>day.visits).length,5);
 assert.equal(j.travelSegments.length,4);
 assert.ok(j.travelSegments.every(s=>s.departAt===null&&s.arriveAt===null));
 assert.equal(j.lodging.flatMap(group=>group.nights).length,3);
 const [first,next]=days[0].legs;
 assert.ok(first.toId===next.fromId&&first.toId===j.lodging[0].chosenOptionId);
 assert.ok(days[3].legs.some(l=>l.mode==='taxi'&&l.durationMinutes===35&&l.departAt===null&&l.arriveAt===null));
 const fixed=days[1].visits.filter(v=>v.kind==='protected');
 assert.equal(fixed.length,1);
 assert.ok(days[1].date==='2027-01-23'&&days[1].zone==='Europe/Madrid'&&fixed[0].start===900&&fixed[0].durationMinutes===60);
 assert.match(fixed[0].place.name,/برادو|prado/i);
}
async function checkDays(page,j,selectDay){
 checkJourney(j);
 const hotel=j.lodging[0].options.find(o=>o.id===j.lodging[0].chosenOptionId);
 for(const n of [1,2,3,4]){
  await selectDay(n);
  const text=await page.locator('body').innerText();
  assert.ok(text.includes('خطة تحتاج استكمالًا'));
  if(n<4)assert.ok(text.includes(hotel.name));
  if(n===2)assert.ok(/15:00.*16:00/.test(text));
  if(n===3)assert.ok((text.match(/وقت المغادرة غير محدد/g)??[]).length>=2);
  if(n===4)assert.ok(/سيارة أجرة · 35 دقيقة[\s\S]*وقت المغادرة غير محدد.*وقت الوصول غير محدد/.test(text));
 }
}
function pickChange(j){
 // Pick an existing unprotected visit with enough slack. The server
 // independently validates the preview before enabling a write.
 for(const index of [1,2,0]){
  const day=j.referencePlan.days[index];
  const visits=day.visits.filter(v=>flexibleVisit(day,v.id));
  for(const [position,v] of visits.entries()){
   for(const offset of [15,-15,30,-30]){
    const start=v.start+offset;
    if(start<0||start>=1440||start%15!==0)continue;
    const preview=previewVisit(day,v.id,clock(start));
    if(!preview.error&&!preview.outsideHours)return {index,position,start,id:v.id};
   }
  }
 }
 throw new Error('No eligible visit');
}
async function changeVisit(page,before,controls){
 const {button,click,read,selectDay}=controls;
 const change=pickChange(before.journey);
 await selectDay(change.index+1);
 await button('معاينة وقت آخر').nth(change.position).click();
 const [hour,minute]=clock(change.start).split(':');
 for(const [unit,value] of [['الساعة',hour],['الدقائق',minute]]){
  const group=page.getByRole('radiogroup',{name:'بداية الزيارة: '+unit,exact:true});
  await group.getByRole('radio',{name:(unit==='الساعة'?'الساعة ':'الدقيقة ')+value,exact:true}).click();
 }
 await click('معاينة التعديل');
 const [after]=await Promise.all([read('/model'),click('حفظ التعديل')]);
 await page.getByText('حُفظ وقت الزيارة في «رحلاتي».',{exact:true}).waitFor();
 assert.ok(before.id===after.id&&before.revision+1===after.revision);
 const expected=structuredClone(before.journey),day=expected.referencePlan.days[change.index];
 day.visits.find(v=>v.id===change.id).start=change.start;
 const edited=after.journey.referencePlan.days[change.index];
 for(const l of day.legs.filter(l=>l.fromId===change.id||l.toId===change.id)){
  const {departAt,arriveAt}=edited.legs.find(row=>row.id===l.id);
  Object.assign(l,{departAt,arriveAt});
 }
 assert.ok(same(expected,after.journey));
 await checkDays(page,after.journey,selectDay);
 return after.revision;
}
async function exercise(page,item,controls){
 const {click,read,button,selectDay}=controls;
 await button('استرجع الطلب السابق دون بحث جديد').waitFor();
 assert.equal(await button('اقترح البرنامج').count(),0);
 const [draft]=await Promise.all([read('/itineraries/'+item.input.requestId),click('استرجع الطلب السابق دون بحث جديد')]);
 await page.getByTestId('traveler-program').waitFor();
 await checkDays(page,draft.journey,selectDay);
 await page.getByRole('checkbox').click();
 await button(/احفظ/).click();
 await click('رجوع إلى رحلاتي');
 const [before]=await Promise.all([read('/model'),click('افتح البرنامج')]);
 assert.ok(same(before.journey,draft.journey));
 await checkDays(page,before.journey,selectDay);
 return changeVisit(page,before,controls);
}

export async function checkRecordedTrip(browser,directory,controls){
 const {host,item,mode}=await selectTravelerCase('--recover-cal04','MAD-SEV-CAL-04-20270122');
 const proof=copyProof({input:item.input,generationCalls:()=>host.generationCalls()},false);
 let page,web;
 try{
  web=await openLocalWeb(host,directory,proof.intercept);
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  const counts=await bindCase(page,web.base,item,mode);
  await bindSession(page,web.base,host);
  let blocked=0;
  await page.route(web.base+'/itineraries/jobs',route=>{blocked++;return route.abort()});
  await page.goto(web.base+'/');
  const revision=await exercise(page,item,controls(page));
  const {submitted,httpSteps,injectedCalls}=proof.summary();
  assert.equal(injectedCalls,0);
  assert.equal(blocked+submitted,0);
  assert.deepEqual(httpSteps,['draft','saved','listed','opened','previewed','edited','readBack']);
  assert.ok(counts().firstTableMs>0);
  console.log(JSON.stringify({recorded:true,submitted,generationCalls:injectedCalls,httpSteps,revision,pradoUnchanged:true,...counts()}));
 }finally{
  await page?.close();
  web?.server.close();web?.server.closeAllConnections();
  await host.close();
 }
}
