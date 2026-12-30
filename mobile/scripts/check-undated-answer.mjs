// Local Chrome regression. Use the traveler-general web export and --test-answer transport only.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright-core';
import {startGeneralOperator,enterTravelerWeb} from './general-browser.mjs';
import {openTestAnswerOperator} from './test-answer-library.mjs';
import {generalOperatorLaunchOptions} from '../../scripts/research-general-operator-web.mjs';
import {syntheticTravelerAnswerTransport} from '../../scripts/research-general-traveler-answer-fixture.mjs';
import {openGeneralOperatorArchive} from '../../server/reference-general-operator-archive.mjs';

const proposed=process.argv.includes('--proposed-dates');
async function verifyCards(page){
 await page.getByText('خطة تحتاج استكمالًا',{exact:true}).waitFor();
 if(proposed){
  await page.getByTestId('proposed-dates').waitFor();
  await page.getByText('زيارة مرنة تجريبية',{exact:true}).first().waitFor();
 }else{
  await page.getByText('تواريخ السفر غير محددة',{exact:true}).waitFor();
  await page.getByText('لم يرد جدول يومي',{exact:true}).waitFor();
  assert.equal(await page.getByTestId('schedule-entry').count(),0);
 }
 assert.equal(await page.getByTestId('travel-option').count(),2);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
}

async function exercise(browser,width,loss){
 const store=realpathSync(mkdtempSync(join(tmpdir(),'rihla-undated-')));
 const {owner,options}=generalOperatorLaunchOptions(['--test-answer',store],{CHROME_BIN:process.env.CHROME_BIN});
 const posts=[],errors=[];
 let calls=0,interactions=0,requestId,page,settings,web;
 async function launch(){
  const reopen=!!requestId;
  settings=openTestAnswerOperator(store,reopen?
   {testOnly:true,travelerAnswer:true,model:options.model,reopen,recoveryOnly:true,env:{}}:
   {...options,testTransport:async(body,callbacks)=>{
    assert.equal(++calls,1);
    const input=JSON.parse(body.input);
    assert.equal(input.startDate??null,null);
    assert.equal(input.endDate??null,null);
    // Only the synthetic answer proposes dates. Keep the real request undated.
    const fixture=proposed?{...body,input:JSON.stringify({...input,startDate:'2027-06-01',endDate:'2027-06-02'})}:body;
    return syntheticTravelerAnswerTransport(fixture,callbacks);
   }});
  web=await startGeneralOperator(process.argv[2],{...settings,owner,requestId,recoveryOnly:reopen},
   {dropStages:loss&&!reopen?['run','save']:[]});
  page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844}});
  page.setDefaultTimeout(10000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{
   if(req.method()==='POST')posts.push(new URL(req.url()).pathname);
  });
  const state=page.waitForResponse(r=>r.url().endsWith('/general/sessions')).then(r=>r.json());
  await enterTravelerWeb(page,web);
  const session=await state;
  if(reopen)assert.equal(session.requestId,requestId);
  else requestId=session.requestId;
 }
 async function close(){
  await page?.close();page=null;
  await web?.close();web=null;
  settings?.access.close();settings=null;
 }
 async function click(name){
  await page.getByRole('button',{name,exact:true}).click();interactions++;
 }
 const api=()=>settings.access.forOwner(owner);
 function bytes(){
  const {receipt,binding}=api().recover(requestId);
  return openGeneralOperatorArchive(store).read({...receipt,binding}).bytes;
 }
 try{
  await launch();
  await click('ابدأ');
  await click('مدريد');
  await page.getByRole('textbox',{name:'مدينة المغادرة',exact:true}).fill('الرياض');interactions++;
  const started=performance.now();
  await click('اقترح البرنامج');
  await page.getByTestId('traveler-program').waitFor();
  const visibleMs=Math.round(performance.now()-started);
  await verifyCards(page);
  const original=bytes(),draft=api().result(requestId).travelerAnswer;
  assert.deepEqual(draft.view.days.map(day=>day.date),proposed?['2027-06-01','2027-06-02']:[]);
  await click('احفظ في رحلاتي');
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  assert.deepEqual(web.dropped(),loss?['run','save']:[]);
  await close();
  await launch();
  if(proposed)await page.getByText('فترة مقترحة',{exact:true}).waitFor();
  await click('افتح البرنامج');
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  await verifyCards(page);
  const trips=api().trips.list();
  assert.equal(trips.length,1);
  assert.equal(trips[0].revision,2);
  assert.equal(trips[0].bookingExecuted,false);
  assert.deepEqual(trips[0].view,draft.view);
  assert.deepEqual(bytes(),original);
  assert.equal(calls,1);
  assert.deepEqual(errors,[]);
  assert.deepEqual(posts.filter(p=>p!=='/general/sessions'),[
   '/general/preview','/general/finalize','/general/run','/itineraries/'+requestId+'/approve']);
  console.log(JSON.stringify({width,loss,proposed,visibleMs,interactions,calls,paidCalls:0,unchanged:true}));
 }catch(error){
  console.error(error.message.slice(0,300),await page?.locator('body').innerText().then(t=>t.slice(-450)).catch(()=>''));
  throw error;
 }finally{await close();rmSync(store,{recursive:true,force:true})}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 for(const width of [320,360,390])for(const loss of [false,true])await exercise(browser,width,loss);
}finally{await browser.close()}
