// Opt-in offline checks for check-traveler-cases.mjs <export> --review.
// Real HTTP jobs and isolated browser contexts. Only the browser clock is
// accelerated in the wait test; it is not a provider latency measurement.
import assert from 'node:assert/strict';
import {setTimeout as sleep} from 'node:timers/promises';
import {calibrationCase,calibrationRunIds} from '../../server/reference-whole-calibration-cases.mjs';
import {createCalibrationCaseTest} from '../../tests/helpers/traveler-calibration-cases.mjs';
import {openLocalWeb,bindSession,copyProof} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';

const submit='اقترح البرنامج',resume='استرجع الطلب السابق دون بحث جديد';
const button=(page,name)=>page.getByRole('button',{name,exact:typeof name==='string'});
async function withSession(test,host,check){
 const {browser,directory,item,proof}=test;
 const web=await openLocalWeb(host,directory,proof.intercept);
 let page;
 try{
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  if(test.wait)await page.clock.install();
  const counts=await bindCase(page,web.base,item,'rehearsal');
  await bindSession(page,web.base,host);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.name));
  await page.goto(web.base+'/');
  await check(page,counts);
  assert.deepEqual(errors,[]);
 }finally{
  await page?.close();
  web.server.close();
  web.server.closeAllConnections();
 }
}
async function checkReview(page,pattern){
 await page.getByText(pattern).first().waitFor();
 assert.equal(await button(page,/احفظ|حفظ التعديل/).count(),0);
 assert.equal(await button(page,submit).count(),0);
 assert.equal(await page.getByTestId('traveler-program').count(),0);
}
async function restartCheck(test,host,pattern){
 const connection=await host.restart();
 const fresh={listen:async()=>connection.base,accounts:[connection.owner]};
 await withSession(test,fresh,async page=>{
  await page.getByText('طلب المعايرة السابق',{exact:true}).waitFor();
  await button(page,resume).click();
  if(pattern)await checkReview(page,pattern);
  else await page.getByTestId('traveler-program').waitFor();
 });
}
async function recover(test,index,outcome,pattern){
 const item=calibrationCase(calibrationRunIds[index]);
 const host=createCalibrationCaseTest(item.runId,{outcome});
 const proof=copyProof(host,true);
 const context={...test,item,proof};
 try{
  await withSession(context,host,async page=>{
   await test.enter(page,item);
   await button(page,submit).click();
   await button(page,resume).waitFor();
   if(pattern){
    await button(page,resume).click();
    await checkReview(page,pattern);
   }
  });
  await restartCheck(context,host,pattern);
  const result=proof.summary();
  assert.equal(result.submitted,1);
  assert.equal(result.injectedCalls,1);
  assert.equal(result.dropped,1);
  assert.deepEqual(result.httpSteps,pattern?[]:['draft']);
  console.log(JSON.stringify({number:item.number,outcome,restarted:true,...result}));
 }finally{await host.close()}
}
async function delayed(test){
 const item=calibrationCase(calibrationRunIds[3]);
 const gate=Promise.withResolvers();
 const host=createCalibrationCaseTest(item.runId,{beforeReply:()=>gate.promise});
 const proof=copyProof(host,false);
 try{
  await withSession({...test,item,proof,wait:true},host,async(page,counts)=>{
   await test.enter(page,item);
   await button(page,submit).click();
   await button(page,'عد إلى رحلاتي').waitFor();
   // Advance the page in steps, allowing each network read to finish.
   for(let i=0;i<30;i++){
    const old=proof.summary().readsAfterSubmit;
    await page.clock.fastForward(30000);
    for(let n=0;n<100&&proof.summary().readsAfterSubmit===old;n++)await sleep(20);
    assert.ok(proof.summary().readsAfterSubmit>old);
    await sleep(40);
   }
   assert.equal(await page.getByTestId('traveler-program').count(),0);
   gate.resolve();
   for(let i=0;i<5&&!await page.getByTestId('traveler-program').count();i++){
    await sleep(150);
    await page.clock.fastForward(30000);
   }
   await page.getByTestId('traveler-program').waitFor();
   assert.equal(await page.getByRole('tab',{name:/^اليوم /}).count(),8);
   assert.ok(counts().firstTableMs>=900000);
  });
  const result=proof.summary();
  assert.equal(result.submitted,1);
  assert.equal(result.injectedCalls,1);
  assert.deepEqual(result.httpSteps,['draft']);
  console.log(JSON.stringify({number:item.number,virtualWaitSeconds:900,...result}));
 }finally{gate.resolve();await host.close()}
}
export async function runReviewChecks(browser,directory,enter){
 const test={browser,directory,enter};
 await recover(test,1,'travel-time',/الوصول المقترح.*12:05.*12:00/);
 await recover(test,2,'travel-time',/11:55.*12:00.*14:00.*18:05.*16:00.*18:00/);
 await recover(test,3,'travel-time',/المغادرة المقترح.*23:20.*23:30/);
 await recover(test,2,'timeout',/انتهت مهلة انتظار النموذج/);
 await recover(test,4,'success');
 await delayed(test);
}
