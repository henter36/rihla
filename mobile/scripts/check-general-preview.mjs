import {openSavedModel,checkPromotion} from './replay-decision.mjs';
import {enterTravelerWeb} from './general-browser.mjs';
// Chrome drives only visible controls. The host exchanges a single-use
// launch ticket over HTTP. No page bindings, evaluation or request interception.
import {checkOperator} from './check-general-operator.mjs';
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
 const {click,fill,date}=controls(page);
 if(input.destination)await fill('إلى أين؟',input.destination);
 await click('ابدأ');
 await click('تحديد التواريخ (اختياري)');
 await date(input.startDate);
 await date(input.endDate);
 await click('زيادة البالغون');
 for(const [i,age] of (input.activityPreferences?.childAges??[]).entries()){
  await click('زيادة الأطفال');
  for(let n=0;n<age;n++)await click('زيادة عمر الطفل '+(i+1));
 }
 if(input.origin)await fill('مدينة المغادرة',input.origin);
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
async function cardProof(page,stage){
 const card=page.getByTestId('schedule-visit').first();
 await card.waitFor();
 assert.equal(await card.getByTestId('visit-no-photo').count(),0);
 await card.getByText(/وصف تجريبي/).waitFor();
 assert.equal(await card.getByRole('link',{name:/مصدر النشاط|المصدر:/}).count(),0);
 if(process.env.RIHLA_UI_PROOF)await capture(page,card,stage);
}
async function verifyCards(page,stage){
 const photo=page.getByTestId('v32-photo-prado');
 await photo.waitFor();
 await photo.locator('img').evaluate(img=>img.decode());
 await page.getByTestId('v32-photo-madrid').locator('img').evaluate(img=>img.decode());
 const stay=page.getByTestId('stay-option');
 assert.equal(await stay.count(),2);
 assert.equal(await stay.getByTestId('visit-no-photo').count(),0);
 for(const item of await stay.all())assert.doesNotMatch(await item.innerText(),/مصدر الخيار|example\.invalid/);
 const flights=page.getByTestId('travel-option');
 assert.equal(await flights.count(),2);
 for(const [i,name] of ['first','second'].entries()){
  const option=flights.nth(i);
  await option.getByText(/طيران/).first().waitFor();
  await option.getByText('رحلة تجريبية '+name,{exact:false}).waitFor();
  await option.getByText(/السعر غير محدد/).waitFor();
  assert.doesNotMatch(await option.innerText(),/مصدر الخيار|example\.invalid/);
 }
 const flight=flights.first();
 await stay.first().getByText('العنوان غير محدد').waitFor();
 const choice=stay.nth(1).getByRole('button');
 if(stage==='before')await choice.click();
 await choice.getByText(/إلغاء التفضيل/).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 if(process.env.RIHLA_CARD_PROOF){
  await flight.getByText(/رحلة تجريبية first/).click();
  for(const [name,target] of [['flight',flight],['hotel',stay.first()],['museum',photo]])await capture(page,target,stage+name);
 }
}
async function saveAndEdit(page,draft,lost,web,checkCards=false){
 const {click,button}=controls(page);
 await page.getByRole('checkbox').click();
 await button(/احفظ/).dblclick();
 await click('رجوع إلى رحلاتي');
 const [before]=await Promise.all([read(page,'/model'),click('افتح البرنامج')]);
 assert.equal(before.revision,2);
 assert.equal(before.requestId,draft.requestId);
 assert.deepEqual(before.journey,draft.journey);
 if(before.journey.stops[0].city==='مسقط'){
  await page.getByRole('link',{name:'https://example.invalid/visit'}).waitFor();
  await cardProof(page,'saved');
 }
 if(checkCards)await verifyCards(page,'after');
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
  await web.reopen(draft.requestId);
  await enterTravelerWeb(page,web);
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
async function verifyApproval(page,web,edit,requestId,lost,writes){
 let opened;
 if(lost){
  await web.reopen(requestId,['promote']);
  await enterTravelerWeb(page,web);
  opened=await openSavedModel(path=>read(page,path),controls(page).click);
  assert.equal(opened.id,edit.tripId);
  assert.equal(opened.revision,3);
 }
 const approve=controls(page).button('اعتمد البرنامج للتخطيط');
 const [model]=await Promise.all([read(page,'/model'),approve.dblclick()]);
 if(opened)checkPromotion(opened,model);
 assert.equal(model.id,edit.tripId);
 assert.equal(model.revision,4);
 assert.equal(model.decision.stage,'conditional');
 const notice=page.getByText(/اعتمدت البرنامج للتخطيط فقط/);
 await notice.waitFor();
 if(process.env.RIHLA_UI_PROOF)await capture(page,notice,'approved');
 assert.deepEqual(writes.filter(w=>w.path.endsWith('/approve-draft')).map(w=>w.body),[{baseRevision:3}]);
 assert.equal(web.dropped().includes('promote'),lost);
 console.log(JSON.stringify({approval:model.decision.stage,revision:model.revision,lost,paid:0}));
}
async function verifyRoute(page,label,input,journey){
 const stops=journey.stops.map(stop=>stop.city);
 const expectedCities={description:['زيورخ'],excursion:['مدريد','طليطلة'],bases:['سيول','سوون','بوسان','أولسان'],
  'CAL-11':['روما','فلورنسا','البندقية'],'CAL-12':['زيورخ','إنترلاكن','لوسيرن'],
  'CAL-14':['القاهرة','الأقصر'],'CAL-16':['سيول','بوسان']};
 assert.deepEqual(stops,expectedCities[label]??[input.destination]);
 const paired=label==='excursion'||label==='bases';
 const route=paired?input.destination.split('، '):stops;
 assert.equal(journey.intercity.length,route.length-1);
 for(let i=1;i<route.length;i++){
  if(!paired||i%3!==2)await page.getByRole("button",{name:new RegExp("^"+route[i]+" ·")}).first().click();
  await page.getByText('من '+route[i-1]+' إلى '+route[i],{exact:true}).waitFor();
  await page.getByText(/بديل تجريبي غير مؤكد/).first().waitFor();
  if(paired&&i%3===2)await page.getByText('المبيت بعد العودة إلى '+route[i],{exact:true}).waitFor();
 }
 if(!paired)return;
 for(const day of journey.referencePlan.days){
  assert.equal(day.legs[0].fromId,day.id+':start');
  assert.equal(day.legs.at(-1).toId,day.id+':end');
  assert.ok(day.legs.every(l=>l.departAt===null&&l.arriveAt===null));
 }
}
async function capture(page,control,stage){
 await control.scrollIntoViewIfNeeded();
 const jpeg=await page.screenshot({type:'jpeg',quality:65});
 console.log('CHROME_'+stage+'_'+page.viewportSize().width+' '+jpeg.toString('base64'));
}
async function duplicate(page,web,input,original,dropRun){
 await web.reopen(undefined,dropRun?['run']:[]);
 const opened=read(page,'/general/sessions');
 await enterTravelerWeb(page,web);
 const alias=(await opened).requestId;
 assert.notEqual(alias,original.requestId);
 await firstStep(page,input);
 await details(page,input);
 const [same]=await Promise.all([read(page,dropRun?'/general/sessions/'+alias:'/general/run'),controls(page).click('اقترح البرنامج')]);
 assert.equal(same.requestId,original.requestId);
 assert.equal(same.receipt.receiptId,original.receipt.receiptId);
 await page.getByTestId('traveler-program').waitFor();
 await web.reopen(alias);
 await enterTravelerWeb(page,web);
 const [model]=await Promise.all([read(page,'/model'),controls(page).click('افتح البرنامج')]);
 assert.equal(model.requestId,original.requestId);
 assert.equal(model.revision,3);
 web.verify(alias);
 console.log(JSON.stringify({alias,dropRun,canonical:same.requestId,receipt:same.receipt.receiptId,executions:web.executions()}));
}
async function resumeLocked(page,web,requestId){
 const resume=controls(page).button('أكمل الطلب نفسه');
 await resume.waitFor();
 assert.equal(web.executions(),0);
 await web.reopen(requestId,['run','save','edit']);
 await enterTravelerWeb(page,web);
 await resume.waitFor();
 const result=read(page,'/general/sessions/'+requestId);
 await resume.dblclick();
 count(page,2);
 return result;
}
async function checkSources(page){
 await page.getByText('خيارات السفر والمبيت',{exact:true}).click();
 if(process.env.RIHLA_UI_PROOF)await capture(page,page.getByTestId('traveler-program'),'plan');
 for(const path of ['visit','search','annotation'])await page.getByRole('link',{name:'https://example.invalid/'+path}).waitFor();
}
const ownerLauncher=process.argv.includes('--owner-launcher');
async function checkCrossing(page,journey,lost){
 await page.getByText(/مثال اصطناعي لعبور خط التاريخ/).waitFor();
 const crossing=journey.outbound.segment;
 assert.ok(Date.parse(crossing.arriveAt)>Date.parse(crossing.departAt));
 assert.ok(crossing.arriveAt.slice(11,16)<crossing.departAt.slice(11,16));
 if(!ownerLauncher)return;
 const back=journey.return.segment;
 assert.equal(back.arriveAt,'2027-04-15T22:00:00+09:00');
 assert.equal(journey.endDate,'2027-04-14');
 await controls(page).selectDay(lost?8:7);
 await page.getByText(/الوصول 2027-04-15 · 22:00/).waitFor();
 assert.equal(await page.getByText('غير محسوم لهذه الليلة',{exact:true}).count(),0);
 console.log(JSON.stringify({arrival:back.arriveAt,departure:back.departAt,endDate:journey.endDate,arrivalDay:lost}));
}
async function submitRequest(page,web,{label,input,lost,requestId,viewport,writes}){
 await firstStep(page,input);
 if(label==='cards'){
  const calendar=page.getByTestId('travel-range');
  await calendar.getByText('4 أيام',{exact:true}).waitFor();
  await calendar.getByRole('button',{name:/العودة ·/}).click();
  await controls(page).date('2027-05-02');
  await calendar.getByText('3 أيام',{exact:true}).waitFor();
  if(process.env.RIHLA_CARD_PROOF)await capture(page,calendar,'calendar');
  await controls(page).click('مسح التاريخين');
  await calendar.getByText('الفترة مرنة').waitFor();
  await controls(page).date(input.startDate);
  await controls(page).date(input.endDate);
 }
 assert.equal(await page.getByText('متصل بخادم التطوير المحلي',{exact:true}).count(),0);
 await details(page,input);
 const {button}=controls(page);
 assert.equal(await button('عاين مدخلات الرحلة').count(),0);
 if(label==='free'&&process.env.RIHLA_UI_PROOF)await capture(page,button('اقترح البرنامج'),'request');
 assert.deepEqual(writes,[{path:'/general/sessions',body:{}}]);
 const previewRead=read(page,'/general/preview').catch(()=>null);
 const recovery=lost?null:read(page,'/general/run').catch(()=>null);
 const draftRead=page.waitForResponse(r=>r.url().endsWith('/itineraries/'+requestId)).catch(()=>null);
 await button('اقترح البرنامج').waitFor();
 const started=Date.now();
 await button('اقترح البرنامج').dblclick();
 count(page,2);
 const preview=await previewRead;
 assert.equal(preview.requestId,requestId);
 assert.equal(preview.status,'preview');
 assert.equal(preview.locked,false);
 const payload={requestId:preview.requestId,...input};
 assert.deepEqual(writes.filter(w=>w.path==='/general/preview'),[{path:'/general/preview',body:{input:payload}}]);
 const evidence={label,lost,viewport,payload,inputFingerprint:preview.inputFingerprint,requestFingerprint:preview.requestFingerprint,
  throughPreview:interactions.get(page),gaps:preview.contractGaps};
 const recorded=lost?await resumeLocked(page,web,requestId):await recovery;
 assert.equal(recorded.mode,'operator');
 assert.equal(web.verify(requestId).receipt.receiptId,recorded.receipt.receiptId);
 assert.equal(recorded.status,'completed');
 assert.deepEqual(recorded.binding,preview.binding);
 assert.equal(recorded.networkExecuted,false);
 assert.equal(recorded.dispatchApproved,false);
 assert.equal(writes.filter(w=>w.path==='/general/run').length,1);
 assert.equal(web.executions(),1);
 const response=await draftRead;
 assert.equal(response?.status(),200);
 await page.getByTestId('traveler-program').waitFor();
 const firstTableMs=Date.now()-started,throughTable=interactions.get(page);
 const draft=await response.json();
 return {preview,payload,evidence,recorded,firstTableMs,throughTable,draft};
}
async function verifyDraft(page,{label,draft,recorded,writes,payload,preview}){
 if(label==='cards')await verifyCards(page,'before');
 if(label==='free')await checkSources(page);
 if(label==='gap'){
  assert.equal(draft.canSaveDraft,true);
  assert.equal(draft.canApprove,false);
  await page.getByText(/انتقال ناقص/).first().waitFor();
 }
 assert.equal(recorded.review?.status,'conditional',JSON.stringify(recorded.review?.issues));
 assert.equal(draft.canApprove,recorded.review.canSave);
 assert.deepEqual(writes.filter(w=>w.path==='/general/finalize').map(w=>w.body),[{input:payload,binding:preview.binding}]);
 assert.equal(writes.filter(w=>w.path==='/itineraries/jobs').length,0);
}
async function exercise(browser,{label,input},lost){
 const web=await checkOperator(resolve(process.argv[2]),lost,label==='gap',label==='cards');
 const viewport=lost?{width:390,height:844}:{width:1366,height:900};
 const page=await browser.newPage({serviceWorkers:'block',viewport});
 page.setDefaultTimeout(8000);
 const writes=[];
 try{
  page.on('request',r=>{if(r.method()==='POST'&&!r.url().endsWith('/general/login'))writes.push({path:new URL(r.url()).pathname,body:r.postDataJSON()})});
  const sessionRead=read(page,'/general/sessions');
  await enterTravelerWeb(page,web);
  const {requestId}=await sessionRead;
  const submission=await submitRequest(page,web,{label,input,lost,requestId,viewport,writes});
  const {preview,payload,evidence,recorded,firstTableMs,throughTable,draft}=submission;
  await verifyDraft(page,{label,writes,...submission});
  const {button}=controls(page);
  const {journey}=draft;
  assert.equal(journey.origin?.city,input.origin);
  assert.equal(journey.estimatedTotalCost,null);
  const protectedRows=journey.referencePlan.days.flatMap(day=>day.visits.filter(v=>v.kind==='protected')
   .map(v=>({date:day.date,start:v.start,duration:v.durationMinutes,title:v.title,place:v.place.name})));
  assert.deepEqual(protectedRows,input.fixedAppointments??[]);
  assert.ok(journey.referencePlan.days.some(day=>day.visits.some(v=>v.kind==='place')));
  assert.equal(journey.referencePlan.days.length+journey.pendingTravelDates.length-journey.dayBindings.filter(b=>b.stopId==='return_city').length,1+(Date.parse(input.endDate)-Date.parse(input.startDate))/86400000);
  const stops=journey.stops.map(stop=>stop.city);

  await verifyRoute(page,label,input,journey);
  if(input.travelerScenario.dateLineCrossing)await checkCrossing(page,journey,lost);
  if(!(draft.canSaveDraft??draft.canApprove)){
   await page.getByText(/البرنامج متاح للمعاينة/).waitFor();
   assert.equal(await button(/احفظ/).count(),0);
   console.log(JSON.stringify({...evidence,receipt:recorded.receipt,firstTableMs,throughTable,protectedRows,stops,crossing:journey.outbound.segment,canSave:false,executions:web.executions(),paid:0}));
   return false;
  }
  if(label==='free')await cardProof(page,'draft');
  const edit=await saveAndEdit(page,draft,lost,web,label==='cards');
  web.verify(requestId);

  const drops=web.dropped();
  assert.deepEqual(drops,lost?['finalize','run','save','edit']:[]);
  const approvals=writes.filter(w=>w.path.endsWith('/approve')).map(w=>w.path);
  assert.deepEqual(approvals,['/itineraries/'+preview.requestId+'/approve','/trips/'+edit.tripId+'/reference-visit-edit/approve']);
  assert.equal(edit.fixed,input.fixedAppointments?.length??0);
  if(label==='excursion')assert.equal(edit.activityId,'day1-visit');
  assert.deepEqual(writes.filter(w=>w.path==='/general/finalize').map(w=>w.body.input),[payload]);
  assert.equal(writes.filter(w=>w.path==='/general/run').length,1);
  assert.equal(writes.filter(w=>w.path==='/itineraries/jobs').length,0);
  assert.equal(web.executions(),1);
  if(label==='gap'){
   const warning=page.getByText(/مسودة محفوظة تحتاج/);
   await warning.waitFor();
   assert.equal(await button('اعتمد البرنامج للتخطيط').count(),0);
   assert.equal(writes.filter(w=>w.path.endsWith('/approve-draft')).length,0);
   if(process.env.RIHLA_UI_PROOF)await capture(page,warning,'blocked');
  }
  if(label==='excursion'&&draft.decision){
   assert.equal(draft.canSaveDraft,true);
   assert.equal(draft.canApprove,true);
   await verifyApproval(page,web,edit,requestId,lost,writes);
   web.verify(requestId);
  }
  if(label==='free')await duplicate(page,web,input,recorded,lost);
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
async function launcherProof(){
 const web=await checkOperator(resolve(process.argv[2]),false);
 try{
  await web.ownerLaunch(async page=>{
   page.setDefaultTimeout(12000);
   await firstStep(page,free.input);
   await details(page,free.input);
   assert.equal(web.executions(),0);
   const [state]=await Promise.all([read(page,'/general/run'),controls(page).click('اقترح البرنامج')]);
   await page.getByTestId('traveler-program').waitFor();
   const original=web.verify(state.requestId);
   assert.equal(original.status,'completed');
   console.log(JSON.stringify({ownerLauncher:true,executions:web.executions(),paid:0,receipt:original.receipt.receiptId}));
  });
 }finally{await web.close()}
}
async function periodProbe(browser,description){
 const web=await checkOperator(resolve(process.argv[2]),description);
 const viewport=description?{width:390,height:844}:{width:1366,height:900};
 const page=await browser.newPage({viewport});
 page.setDefaultTimeout(9000);
 const paths=[];
 try{
  page.on('request',r=>{if(r.method()==='POST')paths.push(new URL(r.url()).pathname)});
  const opened=read(page,'/general/sessions');
  await enterTravelerWeb(page,web);
  const {requestId}=await opened;
  const {click,fill,button}=controls(page);
  if(!description)await fill('إلى أين؟','القاهرة');
  await click('ابدأ');
  const preferences='رحلة عائلية بين الجبال\n'+'نفضّل الإقامة قرب مسارات سهلة للمشي وأماكن هادئة للأطفال. '.repeat(4).trim();
  if(description)await fill('رغباتك وقيود الرحلة',preferences);
  const preview=page.waitForResponse(r=>r.url().endsWith('/general/preview'));
  const result=read(page,'/itineraries/'+requestId).catch(()=>null);
  if(process.env.RIHLA_UI_PROOF)await capture(page,button('اقترح البرنامج'),'flex');
  const start=Date.now();
  await click('اقترح البرنامج');
  const response=await preview;
  const {input}=response.request().postDataJSON();
  assert.deepEqual(input,description?{requestId,travelerScenario:{preferences}}:{requestId,destination:'القاهرة'});
  assert.equal(response.status(),200);
  if(description)await resumeLocked(page,web,requestId);
  const draft=await result;
  assert.ok(draft?.journey?.dateProposal,JSON.stringify({status:draft?.status,review:draft?.review?.status}));
  const reason=page.getByText(draft.journey.dateProposal.reason,{exact:true});
  await reason.waitFor();
  await page.getByTestId('traveler-program').waitFor();
  const firstTableMs=Date.now()-start,throughTable=interactions.get(page);
  if(process.env.RIHLA_UI_PROOF)await capture(page,reason,'period');
  const edit=await saveAndEdit(page,draft,description,web);
  await reason.waitFor();
  if(process.env.RIHLA_UI_PROOF)await capture(page,reason,'reopened');
  const [approved]=await Promise.all([read(page,'/model'),button('اعتمد البرنامج للتخطيط').dblclick()]);
  assert.equal(approved.id,edit.tripId);
  assert.equal(approved.decision.stage,'conditional');
  assert.equal(approved.revision,4);
  assert.deepEqual(approved.journey.dateProposal,draft.journey.dateProposal);
  assert.equal(paths.filter(path=>path.endsWith('/approve-draft')).length,1);
  assert.equal(paths.filter(path=>path==='/general/run').length,1);
  web.verify(requestId);
  console.log(JSON.stringify({label:'undated',description,viewport,firstTableMs,throughTable,drops:web.dropped(),executions:web.executions(),paid:0}));
 }finally{await page.close();await web.close()}
}
if(ownerLauncher)await launcherProof();
const descriptionOnly={label:'description',input:{travelers:{adults:2,children:0},
 planning:{zone:'Europe/Zurich'},startDate:'2027-04-11',endDate:'2027-04-14',
 travelerScenario:{preferences:'رحلة عائلية\nأفضل المشي قرب البحيرة'}}};
const cards={label:'cards',input:{destination:'مدريد',origin:'الرياض',travelers:{adults:2,children:0},
 planning:{zone:'Europe/Madrid'},startDate:'2027-04-30',endDate:'2027-05-03',
 travelerScenario:{preferences:'رحلة ثقافية'}}};
const cases=[...(process.argv.includes('--cards-probe')?[cards]:[]),...(process.argv.includes('--period-probe')?[descriptionOnly]:[]),...(process.argv.includes('--missing-leg')?[{...free,label:'gap'}]:[]),...(process.argv.includes('--multiple-bases')?[bases]:[]),excursion,free,...examples];
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 let failed=0,blocked=0;
 if(process.argv.includes('--period-probe'))for(const description of [false,true])await periodProbe(browser,description);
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
