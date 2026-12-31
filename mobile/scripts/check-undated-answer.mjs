// Local Chrome regression. Use the traveler-general web export and --test-answer transport only.
import assert from 'node:assert/strict';
import {checkReceiptOutage} from './check-receipt-outage.mjs';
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
const checkLock=process.argv.includes('--check-date-lock');
const checkPreview=checkLock||process.argv.includes('--check-date-preview');
function dateCommand(trip,target){
 return {tripId:trip.id,baseRevision:trip.revision,requestId:target,
  startDate:'2027-06-10',endDate:'2027-06-12'};
}

// Probe the internal operation against the actual Chrome save, never from
// the page. No conversion command or candidate goes over HTTP.
function previewDates(api,trip,target){
 const command=dateCommand(trip,target);
 const before=api.recover(target);
 assert.equal(before.status,'session_open');
 assert.equal(before.receipt,null);
 const candidate=api.trips.prepareDateConversion(command);
 assert.equal(candidate.status,'date_conversion_prepared');
 assert.equal(candidate.source.tripId,trip.id);
 assert.equal(candidate.source.requestId,trip.requestId);
 assert.equal(candidate.source.baseRevision,trip.revision);
 assert.equal(candidate.target.requestId,target);
 assert.deepEqual(candidate.selection.confirmed,{startDate:null,endDate:null});
 assert.deepEqual(candidate.selection.suggested,trip.view.period);
 assert.deepEqual(candidate.selection.chosen,{startDate:command.startDate,endDate:command.endDate});
 assert.equal(candidate.selection.durationDays,3);
 assert.deepEqual(candidate.priorPlan,{view:trip.view,review:trip.review});
 assert.equal(candidate.dispatchApproved,false);
 assert.equal(candidate.networkExecuted,false);
 assert.equal(candidate.bookingExecuted,false);
 assert.equal(Object.hasOwn(candidate,'requestBody'),false);
 assert.deepEqual(api.recover(target),before);
 assert.deepEqual(api.trips.list(),[trip]);
 assert.ok(candidate.candidateFingerprint);
 return candidate.candidateFingerprint;
}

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
 const posts=[],errors=[],timings=[];
 const repeated=loss&&process.argv.includes('--recheck-receipt');
 function commit(label,save=false){
  return checkReceiptOutage({page,click,writes:posts,label,save,repeated,timings});
 }
 let calls=0,interactions=0,requestId,page,settings,web;
 async function launch(edit=false){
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
  const drops=reopen?[]:['run','save'];
  if(edit)drops.push('edit');
  web=await startGeneralOperator(process.argv[2],{...settings,owner,requestId,recoveryOnly:reopen},
   {dropStages:loss?drops:[]});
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
 async function openSaved(edit){
  await close();
  await launch(edit);
  if(proposed)await page.getByText('فترة مقترحة',{exact:true}).waitFor();
  await click('افتح البرنامج');
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  await verifyCards(page);
 }
 async function verifyLock(trip,target,fingerprint){
  const command=dateCommand(trip,target);
  const draft=api().prepareDateConversionRequest(command,fingerprint);
  // Discard the lock response. After restart use only the target ID to recover.
  api().lockDateConversionRequest(command,fingerprint,draft.snapshotFingerprint);
  await openSaved(false);
  const recovered=api().recoverDateConversionRequest(target);
  assert.deepEqual(recovered,{status:'date_conversion_locked',requestId:target,runId:draft.target.runId,
   snapshot:draft,receipt:null,bookingExecuted:false,dispatchApproved:false,networkExecuted:false});
  const alias=api().createSession().requestId;
  assert.notEqual(alias,target);
  const retry=dateCommand(trip,alias);
  const candidate=api().trips.prepareDateConversion(retry);
  const duplicate=api().prepareDateConversionRequest(retry,candidate.candidateFingerprint);
  assert.equal(duplicate.logicalFingerprint,draft.logicalFingerprint);
  assert.deepEqual(api().lockDateConversionRequest(retry,candidate.candidateFingerprint,duplicate.snapshotFingerprint),recovered);
  assert.deepEqual(api().recoverDateConversionRequest(alias),recovered);
  assert.deepEqual(api().trips.list(),[trip]);
 }
 async function verifyPreview(saved,target){
  const first=previewDates(api(),saved,target);
  let current=saved,expected=first,changed;
  if(proposed){
   await click('عرض اليوم 1');
   const activity=saved.view.days[0].schedule[0];
   const choice=saved.choices.find(c=>c.id===activity.id);
   assert.ok(choice);
   await commit('غيّر وقت '+activity.title+' إلى '+choice.start);
   changed=new RegExp(choice.start+'.? — ');
   await page.getByText(changed).first().waitFor();
   assert.deepEqual(web.dropped(),loss?['edit']:[]);
   current=api().trips.get(saved.id);
   assert.equal(current.revision,saved.revision+1);
   assert.equal(current.view.days[0].schedule[0].start,choice.start);
   assert.throws(()=>previewDates(api(),saved,target),{code:'REFERENCE_CONVERSION_STALE'});
   expected=previewDates(api(),current,target);
   assert.notEqual(expected,first);
  }
  await openSaved(false);
  assert.equal(previewDates(api(),current,target),expected);
  if(checkLock)await verifyLock(current,target,expected);
  if(changed){
   await click('عرض اليوم 1');
   await page.getByText(changed).first().waitFor();
  }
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
  await commit('احفظ في رحلاتي',true);
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  assert.deepEqual(web.dropped(),loss?['run','save']:[]);
  const target=checkPreview?api().createSession().requestId:null;
  await openSaved(checkPreview&&proposed);
  const trips=api().trips.list();
  assert.equal(trips.length,1);
  assert.equal(trips[0].revision,2);
  assert.equal(trips[0].bookingExecuted,false);
  assert.deepEqual(trips[0].view,draft.view);
  if(checkPreview)await verifyPreview(trips[0],target);
  assert.deepEqual(bytes(),original);
  assert.equal(calls,1);
  assert.deepEqual(errors,[]);
  assert.deepEqual(posts.filter(p=>p!=='/general/sessions'),[
   '/general/preview','/general/finalize','/general/run','/itineraries/'+requestId+'/approve',
   ...(checkPreview&&proposed?['/trips/'+trips[0].id+'/reference-visit-edit/approve']:[])]);
  if(repeated)assert.equal(timings.length,checkPreview&&proposed?2:1);
  console.log(JSON.stringify({width,loss,proposed,checkPreview,checkLock,timings,visibleMs,interactions,calls,paidCalls:0,unchanged:true}));
 }catch(error){
  console.error(error.message.slice(0,300),await page?.locator('body').innerText().then(t=>t.slice(-450)).catch(()=>''));
  throw error;
 }finally{await close();rmSync(store,{recursive:true,force:true})}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 for(const width of [320,360,390])for(const loss of [false,true])await exercise(browser,width,loss);
}finally{await browser.close()}
