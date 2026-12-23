// Local CAL-04 or CAL-05 copy only. The caller suppresses browser errors (which may
// contain private text). Return counts and booleans, never itinerary data.
import assert from 'node:assert/strict';
import {isDeepStrictEqual as same} from 'node:util';
import {openLocalWeb,bindSession,copyProof,selectTravelerCase} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';
import {previewRecordedVisit} from './recorded-visit.mjs';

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
async function madridDays(page,j,selectDay){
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
async function changeVisit(page,before,controls,checkDays){
 const {click,read,selectDay}=controls;
 const change=await previewRecordedVisit(page,before.journey,controls);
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
 const checkDays=item.number==='05'?(await import('./recorded-cape-town.mjs')).capeTownDays:madridDays;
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
 return changeVisit(page,before,controls,checkDays);
}

export async function checkRecordedTrip(browser,directory,controls,flag){
 if(!['--recover-cal04','--recover-cal05'].includes(flag))throw new Error('Recorded session required');
 const run=flag==='--recover-cal05'?'CPT-CAL-05-20270215':'MAD-SEV-CAL-04-20270122';
 const {host,item,mode}=await selectTravelerCase(flag,run);
 const proof=copyProof({input:item.input,generationCalls:()=>host.generationCalls()},false);
 let page,web;
 try{
  web=await openLocalWeb(host,directory,proof.intercept);
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  const counts=await bindCase(page,web.base,item,mode);
  await bindSession(page,web.base,host);
  const writes={trip:0,edit:0};
  page.on('request',req=>{
   if(req.method()!=='POST')return;
   const path=new URL(req.url()).pathname;
   if(path==='/itineraries/'+item.input.requestId+'/approve')writes.trip++;
   if(path.endsWith('/reference-visit-edit/approve'))writes.edit++;
  });
  let blocked=0;
  await page.route(web.base+'/itineraries/jobs',route=>{blocked++;return route.abort()});
  await page.goto(web.base+'/');
  const revision=await exercise(page,item,controls(page));
  const {submitted,httpSteps,injectedCalls}=proof.summary();
  assert.deepEqual(writes,{trip:1,edit:1});
  assert.equal(injectedCalls,0);
  assert.equal(blocked+submitted,0);
  assert.deepEqual(httpSteps,['draft','saved','listed','opened','previewed','edited','readBack']);
  assert.ok(counts().firstTableMs>0);
  const evidence=item.number==='05'?{hotelStopsUnchanged:true}:{pradoUnchanged:true};
  console.log(JSON.stringify({recorded:true,number:item.number,writes,submitted,generationCalls:injectedCalls,httpSteps,revision,...evidence,...counts()}));
 }finally{
  await page?.close();
  web?.server.close();web?.server.closeAllConnections();
  await host.close();
 }
}
