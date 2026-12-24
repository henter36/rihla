// Chrome drives only visible controls. The host exchanges a single-use
// launch ticket over HTTP. No page bindings, evaluation or request interception.
import {openGeneralWeb} from './general-web-host.mjs';
import {previewRecordedVisit} from './recorded-visit.mjs';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {INTERESTS} from '../ui/new-trip-model.cjs';
import {modeChoices} from '../ui/traveler-case.cjs';

const profiles=new URL('../../server/fixtures/general-calibration/',import.meta.url);
const examples=readdirSync(profiles).filter(n=>n.endsWith('.json')).sort((a,b)=>a.localeCompare(b)).map(n=>JSON.parse(readFileSync(new URL(n,profiles))));
const interactions=new WeakMap();
function count(page,n=1){interactions.set(page,(interactions.get(page)??0)+n)}
function controls(page){
 const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
 const click=name=>{count(page);return button(name).click()};
 const fill=(name,value)=>{count(page);return page.getByRole('textbox',{name,exact:true}).fill(value)};
 const text=name=>{count(page);return page.getByText(name,{exact:true}).click()};
 async function date(day){
  for(let i=0;i<6&&!await page.getByRole('button',{name:day,exact:true}).count();i++)await click('الشهر التالي');
  await click(day);
 }
 async function hour(label,value){
  count(page);await page.getByRole('radiogroup',{name:label+': الساعة',exact:true}).getByRole('radio',{name:'الساعة '+value,exact:true}).click();
 }
 const selectDay=n=>{count(page);return page.getByRole('tab',{name:new RegExp('^اليوم '+n+' ')}).click()};
 return {click,fill,text,date,hour,button,selectDay};
}
async function firstStep(page,input){
 const {click,fill,text,date}=controls(page);
 await fill('إلى أين؟',input.destination);
 await click('ابدأ');
 await text('تاريخ أو تاريخان');
 await date(input.startDate);
 await date(input.endDate);
 await click('زيادة البالغون');
 for(const [i,age] of (input.activityPreferences?.childAges??[]).entries()){
  await click('زيادة الأطفال');
  for(let n=0;n<age;n++)await click('زيادة عمر الطفل '+(i+1));
 }
 if(input.origin)await fill('الانطلاق من',input.origin);
 await click('أعدّ رحلتي');
 await page.getByRole('textbox',{name:'مدينة المغادرة'}).waitFor();
}
async function details(page,input){
 const {fill,click,text,hour}=controls(page);
 const scenario=input.travelerScenario;
 await fill('رغباتك وقيود الرحلة','نص قبل التعديل');
 await fill('رغباتك وقيود الرحلة',scenario.preferences);
 await fill('المنطقة الزمنية للبرنامج والمواعيد',input.planning.zone);
 if(input.originCountry)await fill('دولة المغادرة',input.originCountry);
 if(scenario.totalBudget){
  await fill('الميزانية المستهدفة للرحلة كاملة',String(scenario.totalBudget.amount));
  await fill('رمز العملة',scenario.totalBudget.currency);
 }
 if(scenario.dateLineCrossing)await click('أعبر خط التاريخ الدولي');
 for(const [key,label] of [['arrival','الوصول'],['departure','المغادرة']]){
  const at=scenario[key]?.earliest;
  if(!at)continue;
  await click('أضف وقت '+label);
  await hour('وقت '+label,at.slice(11,13));

 }
 await click(/تفاصيل إضافية/);
 for(const interest of input.activityPreferences?.interests??[])await text(INTERESTS.find(x=>x.value===interest).label);
 for(const mode of input.planning.mobility?.modes??[])await text(mode==='flight'?'طيران':modeChoices.find(x=>x.value===mode).label);
 for(const appt of input.fixedAppointments??[]){
  await click('+ أضف موعدًا ثابتًا');
  await fill('اسم الموعد',appt.title);
  await fill('المكان',appt.place);
  const n=1+(Date.parse(appt.date)-Date.parse(input.startDate))/86400000;
  count(page);await page.getByText(new RegExp('^اليوم '+n+' ·')).click();
  await hour('الوقت',String(appt.start/60));
  if(appt.duration===120)await text('ساعتان');
  await click('أضفه');
 }
}
function read(page,path){
 return page.waitForResponse(r=>r.url().endsWith(path)&&r.ok()).then(r=>r.json());
}
async function saveAndEdit(page,draft,lost){
 const {click,button}=controls(page);
 await page.getByRole('checkbox').click();
 await button(/احفظ/).dblclick();
 await click('رجوع إلى رحلاتي');
 const [before]=await Promise.all([read(page,'/model'),click('افتح البرنامج')]);
 assert.equal(before.revision,2);
 assert.equal(before.requestId,draft.requestId);
 assert.deepEqual(before.journey,draft.journey);
 const change=await previewRecordedVisit(page,before.journey,controls(page));
 if(change.preview.impact.gapMinutes===null){
  await page.getByText(/وقت الانتقال غير محدد. لن يغيّر/).waitFor();
 }
 const [after]=await Promise.all([read(page,'/model'),button('حفظ التعديل').dblclick()]);
 await page.getByText('حُفظ وقت الزيارة في «رحلاتي».',{exact:true}).waitFor();
 assert.equal(after.revision,3);
 const expected=structuredClone(before);
 expected.revision++;
 const visits=expected.journey.referencePlan.days.flatMap(d=>d.visits);
 visits.find(v=>v.id===change.id).start=change.start;
 assert.deepEqual(after,expected);
 if(lost){
  await page.reload();
  const [reopened]=await Promise.all([read(page,'/model'),click('افتح البرنامج')]);
  assert.deepEqual(reopened,after);
 }
 const all=model=>model.journey.referencePlan.days.flatMap(d=>d.visits);
 const fixed=model=>all(model).filter(v=>v.kind==='protected');
 assert.deepEqual(fixed(after),fixed(before));
 assert.equal(all(after).find(v=>v.id===change.id).start,change.start);
 assert.deepEqual(after.journey.lodging,before.journey.lodging);
 assert.deepEqual(after.journey.referencePlan.days.map(d=>d.legs),before.journey.referencePlan.days.map(d=>d.legs));
 for(const key of ['outbound','return','intercity','windows'])assert.deepEqual(after.journey[key],before.journey[key]);
 return {fixed:fixed(after).length,tripId:after.id,activityId:change.id,previousStart:change.preview.impact.previousStart,proposedStart:change.start};
}
async function verifyRoute(page,label,input,journey){
 const stops=journey.stops.map(stop=>stop.city);
 const expectedCities={excursion:['مدريد','طليطلة'],bases:['سيول','سوون','بوسان','أولسان'],
  'CAL-11':['روما','فلورنسا','البندقية'],'CAL-12':['زيورخ','إنترلاكن','لوسيرن'],
  'CAL-14':['القاهرة','الأقصر'],'CAL-16':['سيول','بوسان']};
 assert.deepEqual(stops,expectedCities[label]??[input.destination]);
 const paired=label==='excursion'||label==='bases';
 const route=paired?input.destination.split('، '):stops;
 assert.equal(journey.intercity.length,route.length-1);
 for(let i=1;i<route.length;i++){
  if(!paired||i%3!==2)await page.getByRole("button",{name:new RegExp("^"+route[i]+" ·")}).first().click();
  await page.getByText('من '+route[i-1]+' إلى '+route[i],{exact:true}).waitFor();
  if(paired&&i%3===2)await page.getByText('المبيت بعد العودة إلى '+route[i],{exact:true}).waitFor();
 }
 if(!paired)return;
 for(const day of journey.referencePlan.days){
  assert.equal(day.legs[0].fromId,day.id+':start');
  assert.equal(day.legs.at(-1).toId,day.id+':end');
  assert.ok(day.legs.every(l=>l.departAt===null&&l.arriveAt===null));
 }
}
async function exercise(browser,{label,input},lost){
 const web=await openGeneralWeb(resolve(process.argv[2]),{loseResponse:lost});
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
 page.setDefaultTimeout(8000);
 const writes=[];
 try{
  const login=await page.request.post(web.base+'/rehearsal/login',{headers:{Authorization:'Bearer '+web.ticket}});
  assert.equal(login.status(),200);
  page.on('request',r=>{if(r.method()==='POST')writes.push({path:new URL(r.url()).pathname,body:r.postDataJSON()})});
  await page.goto(web.base+'/');
  await firstStep(page,input);
  await details(page,input);
  const {button,click,fill}=controls(page);
  const expected=[{path:'/rehearsal/sessions',body:{}}];
  if(label==='free'){
   await fill('رغباتك وقيود الرحلة','صيغة أولية');
   const [old]=await Promise.all([read(page,'/rehearsal/preview'),click('عاين مدخلات الرحلة')]);
   await button('اقترح البرنامج').waitFor();
   await fill('رغباتك وقيود الرحلة',input.travelerScenario.preferences);
   await button('عاين مدخلات الرحلة').waitFor();
   assert.equal(await button('اقترح البرنامج').count(),0);
   expected.push({path:'/rehearsal/preview',body:{input:{...input,requestId:old.requestId,travelerScenario:{preferences:'صيغة أولية'}}}});
  }
  const [preview]=await Promise.all([read(page,'/rehearsal/preview'),button('عاين مدخلات الرحلة').dblclick()]);
  count(page,2);
  const payload={requestId:preview.requestId,...input};
  assert.deepEqual(writes,[...expected,{path:'/rehearsal/preview',body:{input:payload}}]);
  const evidence={label,lost,payload,inputFingerprint:preview.inputFingerprint,requestFingerprint:preview.requestFingerprint,
   throughPreview:interactions.get(page),gaps:preview.contractGaps};
  assert.equal(preview.status,'preview');
  assert.equal(preview.locked,false);
  const recovery=read(page,lost?'/rehearsal/sessions/'+preview.requestId:'/rehearsal/run').catch(()=>null);
  const draftRead=page.waitForResponse(r=>r.url().endsWith('/itineraries/'+preview.requestId)).catch(()=>null);
  await button('اقترح البرنامج').waitFor();
  const started=Date.now();
  await button('اقترح البرنامج').dblclick();
  count(page,2);
  if(lost){
   await page.getByText(/تعذر التحقق من النتيجة/).first().waitFor();
   await click('استرجع الطلب السابق دون بحث جديد');
  }
  const recorded=await recovery;
  assert.equal(recorded.status,'completed');
  assert.deepEqual(recorded.binding,preview.binding);
  assert.equal(recorded.networkExecuted,false);
  assert.equal(recorded.dispatchApproved,false);
  assert.equal(writes.filter(w=>w.path==='/rehearsal/run').length,1);
  assert.equal(web.executions(),1);
  const response=await draftRead;
  assert.equal(response?.status(),200);
  await page.getByTestId('traveler-program').waitFor();
  const firstTableMs=Date.now()-started,throughTable=interactions.get(page);
  const draft=await response.json();
  assert.equal(recorded.review?.status,'conditional',JSON.stringify(recorded.review?.issues));
  assert.equal(draft.canApprove,recorded.review.canSave);
  assert.deepEqual(writes.filter(w=>w.path==='/rehearsal/finalize').map(w=>w.body),[{input:payload,binding:preview.binding}]);
  assert.equal(writes.filter(w=>w.path==='/itineraries/jobs').length,0);
  const {journey}=draft;
  assert.equal(journey.origin?.city,input.origin);
  assert.equal(journey.estimatedTotalCost,null);
  const protectedRows=journey.referencePlan.days.flatMap(day=>day.visits.filter(v=>v.kind==='protected')
   .map(v=>({date:day.date,start:v.start,duration:v.durationMinutes,title:v.title,place:v.place.name})));
  assert.deepEqual(protectedRows,input.fixedAppointments??[]);
  assert.ok(journey.referencePlan.days.some(day=>day.visits.some(v=>v.kind==='place')));
  assert.equal(journey.referencePlan.days.length+journey.pendingTravelDates.length,1+(Date.parse(input.endDate)-Date.parse(input.startDate))/86400000);
  const stops=journey.stops.map(stop=>stop.city);
  await verifyRoute(page,label,input,journey);
  if(input.travelerScenario.dateLineCrossing){
   await page.getByText(/مثال اصطناعي لعبور خط التاريخ/).waitFor();
   const crossing=journey.outbound.segment;
   assert.ok(Date.parse(crossing.arriveAt)>Date.parse(crossing.departAt));
   assert.ok(crossing.arriveAt.slice(11,16)<crossing.departAt.slice(11,16));
  }
  if(!draft.canApprove){
   await page.getByText(/البرنامج متاح للمعاينة/).waitFor();
   assert.equal(await button(/احفظ/).count(),0);
   console.log(JSON.stringify({...evidence,receipt:recorded.receipt,firstTableMs,throughTable,protectedRows,stops,crossing:journey.outbound.segment,canSave:false,executions:web.executions(),paid:0}));
   return false;
  }
  const edit=await saveAndEdit(page,draft,lost);
  const drops=web.dropped();
  assert.deepEqual(drops,lost?['run','save','edit']:[]);
  const approvals=writes.filter(w=>w.path.endsWith('/approve')).map(w=>w.path);
  assert.deepEqual(approvals,['/itineraries/'+preview.requestId+'/approve','/trips/'+edit.tripId+'/reference-visit-edit/approve']);
  assert.equal(edit.fixed,input.fixedAppointments?.length??0);
  if(label==='excursion')assert.equal(edit.activityId,'day1-visit');
  assert.deepEqual(writes.filter(w=>w.path==='/rehearsal/finalize').map(w=>w.body.input),[payload]);
  assert.equal(writes.filter(w=>w.path==='/rehearsal/run').length,1);
  assert.equal(writes.filter(w=>w.path==='/itineraries/jobs').length,0);
  assert.equal(web.executions(),1);
  console.log(JSON.stringify({...evidence,receipt:recorded.receipt,firstTableMs,throughTable,protectedRows,stops,crossing:journey.outbound.segment,...edit,drops,approvals,reopenedAfterReload:lost,revision:3,executions:web.executions(),paid:0}));
  return true;
 }finally{await page.close();await web.close()}
}
const free={label:'free',input:{destination:'مسقط',origin:'دبي',travelers:{adults:2,children:0},
 planning:{zone:'Asia/Muscat'},startDate:'2027-04-11',endDate:'2027-04-14',
 travelerScenario:{preferences:'أسواق شعبية ومشي قصير'},
 fixedAppointments:[{date:'2027-04-11',title:'موعد محمي',place:'مسقط',start:1140,duration:60}]}};
const excursion={label:'excursion',input:{destination:'مدريد، طليطلة، مدريد',travelers:{adults:2,children:0},
 planning:{zone:'Europe/Madrid'},startDate:'2027-04-11',endDate:'2027-04-13',
 travelerScenario:{preferences:'زيارة طليطلة في اليوم الثاني والعودة للمبيت بمدريد'},
 fixedAppointments:[{date:'2027-04-12',title:'موعد محمي',place:'طليطلة',start:900,duration:60}]}};
const bases={label:'bases',input:{destination:'سيول، سوون، سيول، بوسان، أولسان، بوسان',
 travelers:{adults:2,children:0},planning:{zone:'Asia/Seoul'},startDate:'2027-04-11',endDate:'2027-04-17',
 travelerScenario:{preferences:'زيارتان يوميتان من مدينتي إقامة مختلفتين'},
 fixedAppointments:[{date:'2027-04-12',title:'موعد ثابت',place:'سوون',start:900,duration:60}]}};
const cases=[...(process.argv.includes('--multiple-bases')?[bases]:[]),excursion,free,...examples];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 let failed=0,blocked=0;
 for(const example of cases){
  try{
   for(const lost of [false,true])if(!await exercise(browser,example,lost))blocked++;
  }catch(e){console.error(example.label,e.stack.slice(0,900));failed++}
 }
 console.log(JSON.stringify({failed,blocked}));
 assert.equal(failed,0);
 if(process.argv.includes('--verify-read-only'))assert.equal(blocked,cases.length*2);
 else assert.equal(blocked,0);
}finally{await browser.close()}
