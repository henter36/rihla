// Run from repo root with the traveler-test Expo export at $RUNNER_TEMP/out,
// playwright-core installed under $RUNNER_TEMP, and an empty proof/ directory.
// Uses a temporary SQLite fixture. No provider, production credentials or auth mocks.
import {createRequire} from 'node:module';
import {createServer,request} from 'node:http';
import {writeFileSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {createWholeReferenceFixtureServer} from '../server/reference-whole-device-fixture.mjs';
import {startFlexiblePilotStaticWeb} from '../server/flexible-pilot-web-static.mjs';
const {chromium}=createRequire(process.env.RUNNER_TEMP+'/probe.cjs')('playwright-core');
const sample=JSON.parse(readFileSync('contracts/examples/proposed/reference-whole-journey-v2.json'));
const now=Date.parse('2026-12-18T12:00:00Z'),fixed='موعد محمي — اصطناعي';
function dropReply(reply,res,line,tag){
 reply.once('end',()=>{
  line.push('reply dropped');
  if(tag==='partial'){
   res.writeHead(202,{'Content-Type':'application/json','Content-Length':'200'});
   res.write('{',()=>res.destroy());
  }else res.destroy();
 });
}
async function run(browser,tag){
 const lost=tag!=='normal',events=[],models=[];
 const host=createWholeReferenceFixtureServer({clock:()=>now});
 const backend=await host.listen();
 const server=createServer((req,res)=>{
  const u=new URL(req.url,backend);
  if(u.origin!==backend){res.writeHead(403);res.end();return}
  const upstream=request(u,{method:req.method,headers:req.headers},reply=>{
   const line=[req.method,u.pathname,reply.statusCode];
   events.push(line);console.log('HTTP',...line);
   if(lost&&req.method==='POST'&&u.pathname==='/itineraries/jobs'&&reply.statusCode===202){
    dropReply(reply,res,line,tag);
    reply.resume();return;
   }
   const headers={...reply.headers,connection:'close'};
   delete headers['keep-alive'];
   res.writeHead(reply.statusCode,headers);reply.pipe(res);
  });
  upstream.on('error',()=>res.destroy());req.pipe(upstream);
 });
 // Chromium can retry a POST when a reused socket closes before response headers.
 // The isolated test host uses a fresh connection for each request.

 const base=await startFlexiblePilotStaticWeb({server},process.env.RUNNER_TEMP+'/out');
 server.prependListener('request',(_req,res)=>res.setHeader('Connection','close'));
 const page=await browser.newPage({viewport:{width:1100,height:1000},timezoneId:'Asia/Riyadh'});
 await page.clock.setFixedTime(new Date(now));
 let taken=false,body,step='home';
 await page.exposeBinding('takeTravelerSession',({frame})=>{
  assert.equal(frame,page.mainFrame());assert.equal(frame.url(),base+'/');assert.equal(taken,false);
  taken=true;console.log("ISSUED",tag);return host.accounts[0].token;
 });
 await page.route('**/*',r=>r.request().url().startsWith(base+'/')?r.continue():r.abort());
 page.on('requestfailed',r=>console.log('FAILED',new URL(r.url()).pathname,r.failure()?.errorText));
 page.on('pageerror',e=>console.log('PAGE',e.message.slice(0,180)));
 page.on('request',r=>{if(r.method()==='POST'&&r.url()===base+'/itineraries/jobs'){body=r.postDataJSON();console.log('INPUT',JSON.stringify(body))}});
 page.on('response',r=>{if(r.ok()&&r.url().endsWith('/model'))models.push(r.json())});
 page.setDefaultTimeout(12000);
 const snap=async name=>{await page.screenshot({path:'proof/'+tag+'-'+name+'.png',fullPage:true});console.log('PASS',tag,name)};
 const click=async name=>{step=String(name);await page.getByText(name,{exact:true}).first().click()};
 const label=name=>page.getByLabel(name,{exact:true}).first();
 const wait=async name=>{step=String(name);await page.getByText(name).first().waitFor()};
 try{
  assert.equal((await fetch(base+'/me/trips')).status,401);
  await page.goto(base+'/');
  await label('إلى أين؟').fill('مدريد وإشبيلية');await snap('01-home');await page.keyboard.press('Enter');
  await click('تاريخ أو تاريخان');
  await label('2026-12-22').click();await label('2026-12-25').click();
  await label('الانطلاق من').fill('الرياض');
  if((await page.locator('[aria-label="إنقاص البالغون"]').first().isDisabled()))await label('زيادة البالغون').click();
  await click('أعدّ رحلتي');await click('تفاصيل إضافية (اختياري)');await click('+ أضف موعدًا ثابتًا');
  await label('اسم الموعد').fill(fixed);
  await label('المكان').fill(sample.draft.journey.referencePlan.days[1].visits[0].place.name);
  await click(/اليوم 2 · 23/);await label('الساعة 15').click();await label('الدقيقة 00').click();
  await click('أضفه');await click('إسبانيا · Madrid');await snap('02-request');await click('اقترح البرنامج');
  if(lost){
   const recover=page.getByText('استرجع الطلب السابق دون بحث جديد',{exact:true}).first();
   await recover.waitFor({timeout:20000});
   await recover.scrollIntoViewIfNeeded();await snap('03-recover');await recover.click();
  }
  await wait('احفظ الرحلة');
  assert.equal(body.destination,sample.input.destination);
  assert.equal(body.fixedAppointments.length,1);assert.ok(!body.planning.basePlace);
  assert.equal(body.fixedAppointments[0].start,900);assert.equal(body.planning.zone,'Europe/Madrid');
  assert.equal(host.generationCalls(),1);
  await page.getByRole('tab',{name:/اليوم 2/}).first().click();await wait(fixed);await page.getByText(fixed,{exact:true}).last().scrollIntoViewIfNeeded();await snap('04-plan');await page.getByRole('checkbox').last().click();await click('احفظ الرحلة');
  await label('رجوع إلى رحلاتي').waitFor();await snap('05-saved');await label('رجوع إلى رحلاتي').click();
  await wait('Madrid — Sevilla');await snap('06-trips');
  await click('افتح البرنامج');
  await page.getByRole('tab',{name:/اليوم 2/}).first().click();await wait(fixed);await page.getByText(fixed,{exact:true}).last().scrollIntoViewIfNeeded();await snap('07-reopened');
  const before=await models.at(-1);
  assert.equal(before.journey.referencePlan.strategy,'reference_model');
  assert.equal(before.journey.referencePlan.days.length,4);
  await click('معاينة وقت آخر');await label('الساعة 12').click();await click('معاينة التعديل');await wait('حفظ التعديل');await page.getByText('حفظ التعديل',{exact:true}).scrollIntoViewIfNeeded();await snap('08-preview');
  await click('حفظ التعديل');await wait('حُفظ وقت الزيارة');await page.getByText(fixed,{exact:true}).last().scrollIntoViewIfNeeded();await snap('09-edited');
  await label('رجوع إلى رحلاتي').click();await click('افتح البرنامج');
  await page.getByRole('tab',{name:/اليوم 2/}).first().click();
  await page.getByText(fixed,{exact:true}).last().scrollIntoViewIfNeeded();await snap('10-persisted');
  const after=await models.at(-1),visits=m=>m.journey.referencePlan.days[1].visits;
  assert.ok(events.filter(([m,p,status])=>m==='GET'&&p==='/trips/'+before.id+'/model'&&status===200).length>=4);
  assert.equal(before.revision,2);assert.equal(after.revision,3);
  assert.equal(before.id,after.id);
  assert.equal(visits(before)[0].id,visits(after)[0].id);
  assert.equal(visits(before)[1].title,fixed);
  assert.equal(visits(before)[1].durationMinutes,60);
  assert.equal(visits(before)[0].start,600);assert.equal(visits(after)[0].start,720);
  assert.equal(visits(before)[1].start,900);assert.deepEqual(visits(after)[1],visits(before)[1]);
  assert.equal(host.generationCalls(),1);
  assert.equal(events.filter(([,p])=>p==='/itineraries/jobs').length,1);
  assert.equal(events.filter(([m,p])=>m==='GET'&&p==='/itineraries/request-id').length,1);
  assert.ok(events.some(([m,p,status])=>m==='GET'&&p==='/itineraries/'+body.requestId&&status===200));
  assert.ok(events.some(([m,p])=>m==='GET'&&p==='/itineraries/jobs/'+body.requestId));
  assert.equal(events.some(line=>line[3]==='reply dropped'),lost);
  assert.equal(events.filter(([m,p])=>m==='POST'&&p==='/itineraries/'+body.requestId+'/approve').length,1);
  writeFileSync('proof/'+tag+'-comparison.json',JSON.stringify({before:visits(before),after:visits(after)},null,2));
  console.log('PASS',tag,'generation=1 flexible 600->720 fixed 900 unchanged',before.revision,after.revision);
 }catch(e){
  console.log('Failed step',step,e.message.slice(0,210));
  console.log('VISIBLE',(await page.locator('body').innerText()).slice(-1100).replaceAll('\n','|'));
  await snap('failure');throw e;
 }finally{
  writeFileSync('proof/'+tag+'.json',JSON.stringify({version:process.env.GITHUB_SHA,body,events,calls:host.generationCalls()},null,2));
  await page.close();server.close();server.closeAllConnections();await host.close();
 }
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',args:['--disable-background-networking']});
try{for(const scenario of ['normal','lost','partial'])await run(browser,scenario)}finally{await browser.close()}
