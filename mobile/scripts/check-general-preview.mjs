// Chrome integration with the in-process preview store from #857. The test
// export injects only {generalPreview} into newTripApi; no production bridge.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {openLocalWeb,bindSession,copyProof,selectTravelerCase} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';
import {createGeneralCalibrationPreviewStore} from '../../server/reference-general-calibration-input.mjs';
import {INTERESTS} from '../ui/new-trip-model.cjs';
import {modeChoices} from '../ui/traveler-case.cjs';

const profiles=new URL('../../server/fixtures/general-calibration/',import.meta.url);
const examples=readdirSync(profiles).filter(n=>n.endsWith('.json')).sort((a,b)=>a.localeCompare(b)).map(n=>JSON.parse(readFileSync(new URL(n,profiles))));
const store=createGeneralCalibrationPreviewStore({model:'gpt-6.2-sol'});
const owner='local-preview-test';
function controls(page){
 const click=name=>page.getByRole('button',{name,exact:typeof name==='string'}).click();
 const fill=(name,value)=>page.getByRole('textbox',{name,exact:true}).fill(value);
 const text=name=>page.getByText(name,{exact:true}).click();
 async function date(day){
  for(let i=0;i<6&&!await page.getByRole('button',{name:day,exact:true}).count();i++)await click('الشهر التالي');
  await click(day);
 }
 async function hour(label,value){
  await page.getByRole('radiogroup',{name:label+': الساعة',exact:true}).getByRole('radio',{name:'الساعة '+value,exact:true}).click();
 }
 return {click,fill,text,date,hour};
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
  await fill('فرق توقيت '+label+' عن UTC',at.slice(19));
 }
 await click(/تفاصيل إضافية/);
 for(const interest of input.activityPreferences?.interests??[])await text(INTERESTS.find(x=>x.value===interest).label);
 for(const mode of input.planning.mobility?.modes??[])await text(mode==='flight'?'طيران':modeChoices.find(x=>x.value===mode).label);
 for(const appt of input.fixedAppointments??[]){
  await click('+ أضف موعدًا ثابتًا');
  await fill('اسم الموعد',appt.title);
  await fill('المكان',appt.place);
  const n=1+(Date.parse(appt.date)-Date.parse(input.startDate))/86400000;
  await page.getByText(new RegExp('^اليوم '+n+' ·')).click();
  await hour('الوقت',String(appt.start/60));
  if(appt.duration===120)await text('ساعتان');
  await click('أضفه');
 }
}
async function exercise(browser,web,host,item,mode,{input,label}){
 const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
 const session=store.createSession(owner),received=[];
 try{
  page.setDefaultTimeout(5000);
  const counts=await bindCase(page,web.base,item,mode);
  await bindSession(page,web.base,host);
  await page.addInitScript(s=>{globalThis.previewSession=s},session);
  await page.exposeBinding('previewFields',({frame},body)=>{
   assert.ok(frame===page.mainFrame()&&frame.url()===web.base+'/');
   received.push(body);
   const {status,contractGaps,networkExecuted,dispatchApproved,requestId,runId}=store.preview(owner,body);
   return {status,contractGaps,networkExecuted,dispatchApproved,requestId,runId};
  });
  await page.goto(web.base+'/');
  await firstStep(page,input);
  await details(page,input);
  assert.equal(received.length,0);
  const button=page.getByRole('button',{name:'عاين مدخلات الرحلة'});
  await button.dblclick();
  await page.getByText(/تمت معاينة المدخلات|يمكنك ترك مدينة الانطلاق|لم نتحقق بعد|تعذرت معاينة الطلب/).first().waitFor();
  assert.deepEqual(received,[{requestId:session.requestId,...input}]);
  const preview=store.preview(owner,received[0]);
  await verifyResult(page,preview,input);
  console.log(JSON.stringify({label,status:preview.status,gaps:preview.contractGaps,interactions:counts().interactions}));
 }finally{await page.close()}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
const {host,item,mode}=await selectTravelerCase('--simulate','MAD-SEV-CAL-04-20270122');
const proof=copyProof(host,false);
let web;
try{
 web=await openLocalWeb(host,resolve(process.argv[2]),proof.intercept);
 const free={label:'free',input:{destination:'مسقط وصور',origin:'المنامة',travelers:{adults:2,children:0},
  planning:{zone:'Asia/Muscat'},startDate:'2027-04-11',endDate:'2027-04-14',travelerScenario:{preferences:'زيارة أسواق ومشي قصير'}}};
 let failed=0;
 for(const example of [free,...examples]){
  try{await exercise(browser,web,host,item,mode,example)}
  catch(e){console.error(example.label,e.message.slice(0,820));failed++}
 }
 assert.equal(failed,0);
 assert.equal(proof.summary().submitted,0);
 assert.equal(proof.summary().injectedCalls,0);
}finally{await browser.close();web?.server.close();web?.server.closeAllConnections();await host.close()}

async function verifyResult(page,preview,input){
  if(preview.requestBody){
   assert.deepEqual(JSON.parse(preview.requestBody.input).travelerScenario,input.travelerScenario);
   assert.ok((await page.locator('body').innerText()).includes('تمت معاينة المدخلات'));
  }else{
   const text=await page.locator('body').innerText();
   assert.ok(preview.contractGaps.length);
   assert.ok(!text.includes('تعذرت معاينة الطلب'));
   if(!input.origin)assert.ok(text.includes('يمكنك ترك مدينة الانطلاق'));
   if(input.travelerScenario.dateLineCrossing)assert.ok(text.includes('لم نتحقق بعد'));
  }
}
