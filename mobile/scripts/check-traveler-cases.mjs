// Offline Playwright acceptance against a real traveler-live-rehearsal export.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {openLocalWeb,bindSession,copyProof,selectTravelerCase} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';
import {calibrationCase,calibrationRunIds} from '../../server/reference-whole-calibration-cases.mjs';
import {travelFields,modeChoices} from '../ui/traveler-case.cjs';
import {INTERESTS} from '../ui/new-trip-model.cjs';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
const dayNumber=(date,start)=>(Date.parse(date)-Date.parse(start))/86400000+1;
function controls(page){
  const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
  const click=name=>button(name).click();
  const fill=(name,value)=>page.getByRole('textbox',{name,exact:true}).fill(value);
  const text=name=>page.getByText(name,{exact:true}).click();
  async function date(day){
   for(let i=0;i<5&&!await button(day).count();i++)await click('الشهر التالي');
   await click(day);
  }
  async function time(label,value){
   const part=(unit,n)=>page.getByRole('radiogroup',{name:label+': '+unit,exact:true}).getByRole('radio',{name:n,exact:true}).click();
   await part('الساعة','الساعة '+value.slice(0,2));
   if(value.slice(3)!=='00')await part('الدقائق','الدقيقة '+value.slice(3));
  }
  const selectDay=n=>page.getByRole('tab',{name:new RegExp('^اليوم '+n+' ')}).click();
  const read=ending=>page.waitForResponse(r=>r.url().endsWith(ending)&&r.status()===200,{timeout:20000}).then(r=>r.json());
  return {click,fill,text,date,time,selectDay,read,button};
}
async function enterTrip(page,input){
  const {click,fill,text,date}=controls(page);
  await fill('إلى أين؟',input.destination);
  await click('ابدأ');
  await text('تاريخ أو تاريخان');
  await date(input.startDate);
  await date(input.endDate);
  await click('زيادة البالغون');
  if(input.travelers.children){
   await click('زيادة الأطفال');
   for(let i=0;i<input.activityPreferences.childAges[0];i++)await click('زيادة عمر الطفل 1');
  }
  await fill('الانطلاق من',input.origin);
  await click('أعدّ رحلتي');
  await page.getByRole('textbox',{name:'مدينة المغادرة'}).waitFor();
}
async function enterDetails(page,item){
  const {click,fill,text,time}=controls(page);
  const {input}=item;
  const {planning}=input;
  if(planning.basePlace)await fill('المبيت (اختياري)',planning.basePlace);
  for(const f of travelFields(item))await time(f.label,f.value);
  if(item.scenario.totalBudget)await fill('ميزانية الرحلة كاملة بالريال',String(item.scenario.totalBudget.amount));
  await click(/تفاصيل إضافية/);
  for(const interest of input.activityPreferences?.interests??[])await text(INTERESTS.find(x=>x.value===interest).label);
  for(const vehicle of planning.mobility?.modes??[])await text(modeChoices.find(x=>x.value===vehicle).label);
  for(const appt of input.fixedAppointments??[]){
   await click('+ أضف موعدًا ثابتًا');
   await fill('اسم الموعد',appt.title);
   await fill('المكان',appt.place);
   const n=dayNumber(appt.date,input.startDate);
   await page.getByText(new RegExp('^اليوم '+n+' ·')).click();
   await time('الوقت',Math.floor(appt.start/60)+':00');
   if(appt.duration===120)await text('ساعتان');
   await click('أضفه');
   await page.getByText(new RegExp(planning.zone.split('/')[1]+'$')).click();
  }
}
async function showTable(page,item,lost){
  const {click,read,selectDay}=controls(page);
  const {input}=item;
  const draft=read('/itineraries/'+input.requestId);
  await click('اقترح البرنامج');
  if(lost)await click('استرجع الطلب السابق دون بحث جديد');
  await page.getByTestId('traveler-program').waitFor({timeout:16000});
  const screen=()=>page.locator('body').innerText();
  const days=dayNumber(input.endDate,input.startDate);
  assert.equal(await page.getByRole('tab',{name:/^اليوم /}).count(),days);
  if(item.number==='04'){
   await selectDay(3);
   assert.match(await screen(),/وقت المغادرة غير محدد/);
  }
  if(item.number==='07'){
   await selectDay(8);
   assert.match(await screen(),/الوصول إلى الرياض/);
  }
  if(item.number==='08')await checkBudget(page);
  return {days,draft:await draft};
}
// Check the text on the traveler's screen, not just HTTP payloads.
// --conditional requires the matching V2 server fix. Synthetic only.
async function checkConditional(page,journey){
 const {selectDay}=controls(page);
 const screen=()=>page.locator('body').innerText();
 assert.equal(journey.referencePlan.days.flatMap(d=>d.visits).length,5);
 assert.equal(journey.travelSegments.length,4);
 assert.ok(journey.travelSegments.every(s=>s.departAt===null&&s.arriveAt===null));
 assert.equal(journey.lodging[0].nights.length,3);
 const [taxi]=journey.referencePlan.days.at(-1).legs;
 assert.deepEqual([taxi.mode,taxi.durationMinutes,taxi.departAt,taxi.arriveAt],['taxi',35,null,null]);
 for(const n of [1,2,3,4]){
  await selectDay(n);
  const text=await screen();
  assert.match(text,/خطة تحتاج استكمالًا/);
  if(n<4)assert.ok(text.includes(journey.lodging[0].options[0].name));
  if(n===1)assert.match(text,/13:30[\s\S]*13:40/);
  if(n===2)assert.match(text,/15:00.*16:00/);
  if(n===3)assert.match(text,/الذهاب إلى Sevilla[\s\S]*العودة إلى Madrid/);
  if(n===4)assert.match(text,/سيارة أجرة · 35 دقيقة[\s\S]*وقت المغادرة غير محدد.*وقت الوصول غير محدد[\s\S]*تحقق من موعد الرحلة قبل مغادرة الفندق/);
 }
}
async function rejectPradoOverlap(page){
  const {time,click,button}=controls(page);
  await time('بداية الزيارة','15:00');
  const rejected=page.waitForResponse(r=>r.url().endsWith('/reference-visit-edit/preview'));
  await click('معاينة التعديل');
  assert.equal((await rejected).status(),422);
  await page.getByText(/يتعذر اعتماد هذا الوقت/).waitFor();
  assert.equal(await button('حفظ التعديل').count(),0);
}
async function checkBudget(page){
 await page.getByText('إجمالي تكلفة الرحلة غير محسوم',{exact:true}).waitFor();
 const text=await page.locator('body').innerText();
 assert.match(text,/السعر غير محدد/);
 assert.match(text,/إجمالي تكلفة الرحلة غير محسوم/);
}
async function saveAndEdit(page,draft,conditional,budget){
  const {click,button,time,selectDay,read}=controls(page);
  const model=()=>read('/model');
  await page.getByRole('checkbox').click();
  await button(/احفظ/).click();
  await click('رجوع إلى رحلاتي');
  const reopened=model();
  await click('افتح البرنامج');
  const before=await reopened;
  assert.deepEqual(before.journey,draft.journey);
  if(budget)await checkBudget(page);
  if(conditional)await checkConditional(page,before.journey);
  await selectDay(2);
  await button('معاينة وقت آخر').first().click();
  if(conditional)await rejectPradoOverlap(page);
  await time('بداية الزيارة','12:00');
  await click('معاينة التعديل');
  if(conditional){
   await page.getByText('أوقات التنقل بالتوقيت المحلي',{exact:true}).waitFor();
   const review=await page.locator('body').innerText();
   assert.match(review,/دون تغيير · المغادرة .*09:00.*الوصول .*10:00/);
   assert.match(review,/قبل التعديل · المغادرة .*11:00.*الوصول .*11:20/);
   assert.match(review,/بعد التعديل · المغادرة .*13:00.*الوصول .*13:20/);
   assert.match(review,/يبقى موعد متحف برادو ثابتًا من .*15:00.*إلى .*16:00/);
  }
  const edited=model();
  await click('حفظ التعديل');
  const after=await edited;
  await page.getByText('حُفظ وقت الزيارة في «رحلاتي».',{exact:true}).waitFor();
  if(budget){
   await selectDay(1);
   await checkBudget(page);
  }
  if(conditional)await checkConditional(page,after.journey);
  return {before,after};
}
function verifyEdit({before,after},input){
  const visits=j=>j.referencePlan.days.flatMap(d=>d.visits.filter(v=>v.kind==='protected'));
  assert.equal(before.id,after.id);
  assert.equal(before.revision,2);
  assert.equal(after.revision,3);
  const previous=before.journey,updated=after.journey;
  assert.equal(visits(previous).length,input.fixedAppointments?.length??0);
  assert.deepEqual(visits(previous),visits(updated));
  for(const [i,fixed] of visits(updated).entries()){
   assert.equal(fixed.start,input.fixedAppointments[i].start);
   assert.equal(fixed.durationMinutes,input.fixedAppointments[i].duration);
  }
  assert.deepEqual(previous.travelSegments,updated.travelSegments);
  assert.deepEqual(previous.lodging,updated.lodging);
  const otherDays=j=>j.referencePlan.days.filter((_,i)=>i!==1);
  assert.deepEqual(otherDays(previous),otherDays(updated));
  const target=previous.referencePlan.days[1].visits.find(v=>v.kind==='place').id;
  const others=j=>j.referencePlan.days[1].visits.filter(v=>v.id!==target);
  assert.deepEqual(others(previous),others(updated));
  const start=j=>j.referencePlan.days[1].visits.find(v=>v.id===target).start;
  assert.notEqual(start(previous),720);
  assert.equal(start(updated),720);
  return visits(updated).length;
}
async function conditionalCase(runId){
 const {conditionalMadrid}=await import('../../tests/helpers/conditional-madrid.mjs');
 const {createCalibrationCaseTest}=await import('../../tests/helpers/traveler-calibration-cases.mjs');
 return {item:calibrationCase(runId),host:createCalibrationCaseTest(runId,{transformClaims:conditionalMadrid}),mode:'rehearsal'};
}
async function run(runId,lost,conditional=false){
 const {item,host,mode}=conditional?await conditionalCase(runId):await selectTravelerCase('--simulate',runId);
 const proof=copyProof(host,lost),{input}=item;
 let web,page;
 try{
  web=await openLocalWeb(host,resolve(process.argv[2]),proof.intercept);
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(7000);
  const counts=await bindCase(page,web.base,item,mode);
  await bindSession(page,web.base,host);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.name));
  await page.goto(web.base+'/');
  await enterTrip(page,input);
  await enterDetails(page,item);
  const {days,draft}=await showTable(page,item,lost);
  if(conditional)await checkConditional(page,draft.journey);
  const fixed=verifyEdit(await saveAndEdit(page,draft,conditional,item.number==='08'),input);
  assert.deepEqual(errors,[]);
  const result=proof.summary();
  assert.equal(result.submitted,1);
  assert.equal(result.injectedCalls,1);
  assert.equal(result.dropped,Number(lost));
  assert.deepEqual(result.httpSteps,['draft','saved','listed','opened','previewed','edited','readBack']);
  assert.ok(result.readsAfterSubmit>0);
  assert.ok(counts().firstTableMs>0);
  assert.ok(counts().throughSubmit>0);
  assert.equal(counts().throughTable,counts().throughSubmit+Number(lost));
  console.log(JSON.stringify({number:item.number,lost,conditional,days,...counts(),...result,fixed}));
 }finally{
  await page?.close();
  web?.server.close();web?.server.closeAllConnections();
  await host.close();
 }
}
try{
 if(process.argv[3]?.startsWith('--recover-')){
  const {checkRecordedTrip}=await import('./check-recorded-trip.mjs');
  try{await checkRecordedTrip(browser,resolve(process.argv[2]),controls,process.argv[3])}catch{
   console.error('لم يكتمل فحص النسخة الخاصة. لم نطلب إعداد برنامج جديد.');
   process.exitCode=1;
  }
 }else if(process.argv[3]==='--conditional'){
  for(const lost of [false,true])await run(calibrationRunIds[0],lost,true);
 }else if(process.argv[3]==='--review'){
  const {runReviewChecks}=await import('./traveler-review-checks.mjs');
  await runReviewChecks(browser,resolve(process.argv[2]),async(page,item)=>{
   await enterTrip(page,item.input);
   await enterDetails(page,item);
  });
 }else for(const lost of [false,true]){
  for(const id of calibrationRunIds)await run(id,lost);
 }
}finally{await browser.close()}
