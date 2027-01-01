// Reopen the actual test ledger in recovery mode without an execution adapter.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {launchConfiguredOwnerGeneralWeb} from '../../scripts/research-general-operator-web.mjs';
import {startGeneralOperator,enterTravelerWeb} from './general-browser.mjs';

function snapshot(directory){
 const db=new DatabaseSync(join(directory,'general-operator-test.sqlite'),{readOnly:true});
 const archives=readdirSync(directory).filter(n=>n.startsWith('general-operator-response-'));
 assert.equal(archives.length,2);
 try{
  return {
   archives:Object.fromEntries(archives.map(n=>[n,readFileSync(join(directory,n))])),
   grants:db.prepare('SELECT COUNT(*) n FROM general_operator_grants').get().n,
   requests:db.prepare('SELECT request_id,claim_id,receipt FROM general_operator_requests ORDER BY request_id').all(),
   trips:db.prepare('SELECT id,revision FROM owned_trips').all()
  };
 }finally{db.close()}
}
async function deniedWrites(page,base,id,requestId){
 for(const path of ['/general/run','/general/dates/prepare','/general/trips/edit-preview','/general/trips/edit-approve',
  '/itineraries/'+requestId+'/approve','/trips/'+id+'/reference-visit-edit/approve']){
  const response=await page.request.post(base+path,{headers:{Origin:base},data:{}});
  assert.equal(response.status(),403,path);
 }
}
async function checkOriginal(page,button,shot){
 await button('العودة إلى رحلاتي').click();
 await button('عرض المسودة الأصلية').click();
 await page.getByText('المسودة الأصلية قبل اعتماد التواريخ',{exact:true}).waitFor();
 await page.getByText('تواريخ السفر غير محددة',{exact:true}).waitFor();
 assert.equal(await button('احفظ في رحلاتي').count(),0);
 await shot('original');
 await button('العودة إلى رحلاتي').click();
 await button('افتح البرنامج').click();
 await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
 await button('عرض اليوم 1').click();
}
async function verifyPage(page,web,{width,loss,id,requestId,stamp}){
 const posts=[],errors=[];
 page.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(10000);
 const button=name=>page.getByRole('button',{name,exact:true});
 const shot=async stage=>{
  if(process.env.RIHLA_DATE_SHOTS)await page.screenshot({path:join(process.env.RIHLA_DATE_SHOTS,width+'-'+loss+'-'+stage+'.png')});
 };
 const start=performance.now();
 await enterTravelerWeb(page,web);
 await page.getByText(/10 – 12 يونيو 2027/).first().waitFor();
 assert.equal(await button('افتح البرنامج').count(),1);
 assert.equal(await page.getByText('فترة مقترحة',{exact:true}).count(),0);
 const listMs=Math.round(performance.now()-start);
 assert.equal(await button('+ رحلة جديدة').count(),0);
 await button('عرض المسودة الأصلية').waitFor();
 await shot('recovered-list');
 const opened=performance.now();
 await button('افتح البرنامج').click();
 await page.getByText('للاطلاع فقط في جلسة الاسترجاع',{exact:true}).waitFor();
 await button('عرض اليوم 1').click();
 const visit=page.getByText(new RegExp(stamp+'.? — ')).first();
 await visit.waitFor();
 const visitMs=Math.round(performance.now()-opened);
 assert.equal(await page.getByRole('button',{name:/^(غيّر وقت|تعديل |راجع اختيار|اختيار تواريخ|احفظ في)/}).count(),0);
 await visit.evaluate(el=>el.scrollIntoView({block:'center'}));
 await shot('recovered-visit');
 await checkOriginal(page,button,shot);
 await visit.waitFor();
 assert.deepEqual(posts.filter(p=>p!=='/general/sessions'),[]);
 const draft=await page.request.get(web.base+'/itineraries/'+requestId);
 assert.equal((await draft.json()).readOnly,true);
 await deniedWrites(page,web.base,id,requestId);
 assert.deepEqual(errors,[]);
 return {listMs,visitMs};
}
export async function checkConvertedRecovery(input){
 const {browser,directory,requestId,width,loss}=input;
 const before=snapshot(directory);
 const setup={directory,requestId,owner:'general-test-owner',executablePath:process.env.CHROME_BIN,
  testOnly:true,recoveryOnly:true,options:{testOnly:true,reopen:true,recoveryOnly:true,model:'synthetic-only',env:{}}};
 let times;
 await launchConfiguredOwnerGeneralWeb(setup,{report:()=>{},exportSite:()=>{},launch:async(_,settings)=>{
  const api=settings.access.forOwner(settings.owner);
  assert.equal(api.dateConversion,undefined);
  assert.equal(settings.travelerAnswer,false);
  const web=await startGeneralOperator(process.argv[2],settings);
  const page=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844}});
  try{times=await verifyPage(page,web,input)}
  finally{await page.close();await web.close()}
 }});
 assert.deepEqual(snapshot(directory),before);
 console.log(JSON.stringify({width,loss,...times,clicks:2,originalRoundTripClicks:5,recoveredRevision:4,denied:6,unchanged:true,paidCalls:0}));
}

// Keep a second authenticated window open on the old revision during approval.
export async function withRecoveryWindow({browser,settings,width,page},approve){
 const web=await startGeneralOperator(process.argv[2],{...settings,recoveryOnly:true,travelerAnswer:false});
 const other=await browser.newPage({serviceWorkers:'block',viewport:{width,height:844}});
 const button=name=>other.getByRole('button',{name,exact:true});
 const posts=[];
 other.on('request',r=>{if(r.method()==='POST')posts.push(new URL(r.url()).pathname)});
 other.setDefaultTimeout(10000);
 try{
  await enterTravelerWeb(other,web);
  await button('افتح البرنامج').click();
  await other.getByText('تواريخ السفر غير محددة',{exact:true}).waitFor();
  await page.bringToFront();
  await approve();
  await other.bringToFront();
  // Headless pages may keep focus when another browser context is active.
  await other.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await button('عرض المسودة الأصلية').waitFor();
  assert.equal(await button('+ رحلة جديدة').count(),0);
  await other.getByText(/10 – 12 يونيو 2027/).first().waitFor();
  await button('افتح البرنامج').click();
  await other.getByText('للاطلاع فقط في جلسة الاسترجاع',{exact:true}).waitFor();
  assert.deepEqual(posts.filter(p=>p!=='/general/sessions'),[]);
  if(process.env.RIHLA_DATE_SHOTS)await other.screenshot({path:join(process.env.RIHLA_DATE_SHOTS,width+'-refreshed.png')});
  console.log(JSON.stringify({width,secondWindow:true,writeRequests:0}));
 }finally{await other.close();await web.close()}
}
