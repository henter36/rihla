// The configured --test-answer operator owns both grants and all responses.
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright-core';
import {generalOperatorLaunchOptions,launchConfiguredOwnerGeneralWeb} from '../../scripts/research-general-operator-web.mjs';
import {syntheticTravelerAnswerTransport} from '../../scripts/research-general-traveler-answer-fixture.mjs';
import {checkConvertedRecovery,withRecoveryWindow} from './check-converted-recovery.mjs';
import {startGeneralOperator,enterTravelerWeb} from './general-browser.mjs';

function claims(directory){
 const db=new DatabaseSync(join(directory,'general-operator-test.sqlite'),{readOnly:true});
 let count;
 try{count=db.prepare('SELECT COUNT(*) n FROM general_operator_requests WHERE claim_id IS NOT NULL').get().n}
 finally{db.close()}
 return Number(count);
}
async function exercise(browser,width,loss){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-web-dates-')));
 const drops=loss?['dates-lock','dates-run','dates-approve']:[];
 const posts=[],errors=[];
 let page,api,original,converted,id,requestId,interactions=0,compareMs,saveMs,throughCompare;
 const button=name=>page.getByRole('button',{name,exact:true});
 const visible=name=>page.getByText(name,{exact:true}).first().waitFor();
 async function click(name){await button(name).click();interactions++}
 const shot=stage=>process.env.RIHLA_DATE_SHOTS?page.screenshot({path:join(process.env.RIHLA_DATE_SHOTS,width+'-'+loss+'-'+stage+'.png')}):undefined;
 const archive=receipt=>readFileSync(join(directory,'general-operator-response-single_operator_test_request-'+receipt+'.json'));
 const current=()=>{
  const list=api.trips.listForRequest(requestId);
  assert.equal(list.length,1);
  return list[0];
 };
 async function visit(action,dropStages=[]){
  const args=['--test-answer',directory];
  if(requestId)args.push(requestId);
  const setup=generalOperatorLaunchOptions(args,{CHROME_BIN:process.env.CHROME_BIN});
  setup.options.testTransport=syntheticTravelerAnswerTransport;
  await launchConfiguredOwnerGeneralWeb(setup,{report:()=>{},exportSite:()=>{},launch:async(_,settings)=>{
   api=settings.access.forOwner(settings.owner);
   requestId??=settings.requestId;
   const web=await startGeneralOperator(process.argv[2],settings,{dropStages});
   page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844}});
   page.setDefaultTimeout(8000);
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
   try{
    await enterTravelerWeb(page,web);
    await action(settings);
    assert.deepEqual(web.dropped(),dropStages);
   }catch(error){
    console.error(error.message.slice(0,260),(await page.locator('body').innerText()).slice(-560));
    throw error;
   }finally{await page.close();await web.close()}
  }});
 }
 async function expiredSelection(){
  // A stale device clock allows an old range. The operator keeps its real clock.
  await page.clock.setFixedTime(new Date('2026-11-01T12:00:00Z'));
  await click('اختيار تواريخ السفر');
  await click('2026-11-10');await click('2026-11-12');
  await click('قارن بالتواريخ الجديدة');
  await visible('انتهت فترة السفر المختارة. مسودتك محفوظة. اختر تواريخ جديدة للمقارنة.');
  assert.equal(await button('استرجع نتيجة التواريخ').count(),0);
  assert.equal(await button('قارن بالتواريخ الجديدة').isDisabled(),true);
  assert.equal(current().revision,2);
  assert.equal(claims(directory),1);
  assert.deepEqual(archive(current().receiptId),original);
  await shot('elapsed');
 }
 async function compare(reselect=false){
  if(!reselect)await click('اختيار تواريخ السفر');
  for(let n=0;n<12&&!await button('2027-06-10').count();n++)await click('الشهر التالي');
  await click('2027-06-10');
  await visible('اختر النهاية');
  assert.equal(await button('قارن بالتواريخ الجديدة').isDisabled(),true);
  await click('2027-06-12');
  await visible('لتغيير التواريخ اختر بداية جديدة');
  assert.equal(await button('قارن بالتواريخ الجديدة').isEnabled(),true);
  await shot('calendar');
  const start=performance.now();
  await click('قارن بالتواريخ الجديدة');
  await visible('قارن البرنامجين');
  compareMs=Math.round(performance.now()-start);
  throughCompare=interactions;
  await visible('البرنامج المقترح بالتواريخ الجديدة');
  await page.getByText(/الغرفة · غير محددة/).first().waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await shot('comparison');
  assert.equal(current().revision,2);
  assert.equal(claims(directory),2);
 }
 async function convert(settings){
  await click('ابدأ');await click('مدريد');
  await page.getByRole('textbox',{name:'مدينة المغادرة',exact:true}).fill('الرياض');interactions++;
  await click('اقترح البرنامج');
  await visible('تواريخ السفر غير محددة');
  await click('احفظ في رحلاتي');
  await visible('مسودة محفوظة');
  id=current().id;original=archive(current().receiptId);
  if(loss==='elapsed')await expiredSelection();
  await compare(loss==='elapsed');
  if(loss&&loss!=='elapsed'){
   await click('الاحتفاظ بالمسودة الحالية');
   assert.equal(current().revision,2);
   await compare();
  }
  if(process.argv.includes('--recover-converted')&&loss===false){
   await withRecoveryWindow({browser,settings,width,page},approveDates);
  }else await approveDates();
 }
 async function approveDates(){
  // Drop only the first recovery GET. No response or scenario data is supplied by the browser.
  if(loss==='double')await page.route(/\/general\/dates\/[0-9a-f-]{36}$/,route=>route.abort(),{times:1});
  const start=performance.now();
  await click('اعتمد التواريخ واحفظ المسودة');
  if(loss==='double'){
   await visible('نتيجة الحفظ غير مؤكدة');
   assert.equal(current().revision,3);
   assert.equal(await button('غيّر التواريخ').count(),0);
   assert.equal(await page.getByText('قارن البرنامجين',{exact:true}).count(),0);
   assert.equal(await page.getByText(/حُفظت المسودة في/).count(),0);
   await shot('unconfirmed');
   await click('استرجع نتيجة التواريخ');
  }
  await button('عرض اليوم 1').waitFor();
  saveMs=Math.round(performance.now()-start);
  const trip=current();
  assert.equal(trip.id,id);assert.equal(trip.revision,3);
  assert.notEqual(trip.requestId,requestId);
  assert.equal(trip.bookingExecuted,false);
  converted=archive(trip.receiptId);
  assert.equal(await button('اختيار تواريخ السفر').count(),0);
  assert.equal(await page.getByTestId('proposed-dates').count(),0);
  await shot('saved');
 }
 async function reopen(){
  await page.getByText(/10 – 12 يونيو 2027/).first().waitFor();
  assert.equal(await page.getByText('فترة مقترحة',{exact:true}).count(),0);
  await shot('trips');
  await click('افتح البرنامج');
  await visible('مسودة محفوظة');
  await click('عرض اليوم 1');
 }
 try{
  await visit(convert,drops);
  let stamp;
  await visit(async()=>{
   await reopen();
   const choice=current().choices[0];
   stamp=choice.start;
   await click('غيّر وقت زيارة مرنة تجريبية إلى '+stamp);
   await page.getByText(new RegExp(stamp+'.? — ')).first().waitFor();
   assert.equal(current().revision,4);
  },loss?['edit']:[]);
  await visit(async()=>{
   await reopen();
   await page.getByText(new RegExp(stamp+'.? — ')).first().waitFor();
   await page.getByText(new RegExp(stamp+'.? — ')).first().evaluate(el=>el.scrollIntoView({block:'center'}));
   await shot('edited');
   const trip=current();
   assert.equal(trip.id,id);assert.equal(trip.revision,4);
   assert.deepEqual(archive(trip.convertedFrom.receiptId),original);
   assert.deepEqual(archive(trip.receiptId),converted);
   assert.equal(api.trips.list().length,1);
   assert.equal(claims(directory),2);
  });
  if(process.argv.includes('--recover-converted')){
   await checkConvertedRecovery({browser,directory,requestId,width,loss,id,stamp});
  }
  assert.deepEqual(errors,[]);
  assert.equal(posts.filter(p=>p==='/general/dates/run').length,loss==='elapsed'?2:1);
  for(const path of ['/general/run','/general/dates/approve'])assert.equal(posts.filter(p=>p===path).length,1);
  console.log(JSON.stringify({width,loss,compareMs,saveMs,throughCompare,interactions,claims:2,paidCalls:0,unchanged:true}));
 }finally{rmSync(directory,{recursive:true,force:true})}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
const cases=[false,true,'double'];
if(process.argv.includes('--elapsed'))cases.push('elapsed');
try{for(const width of [320,360,390])for(const loss of cases)await exercise(browser,width,loss)}
finally{await browser.close()}
