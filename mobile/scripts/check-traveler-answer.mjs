import {chromium} from 'playwright-core';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {openAnswerReplayWeb} from './general-web-host.mjs';
import {enterTravelerWeb} from './general-browser.mjs';
import {answerReplay} from './answer-replay.mjs';
import {openGeneralOperatorArchive} from '../../server/reference-general-operator-archive.mjs';
import {buildTravelerAnswerCandidate} from '../../server/reference-traveler-answer-definition.mjs';
const evidence=[{claim:'Private evidence claim',basis:'published',url:'https://example.test/price',excerpt:'Private evidence excerpt',observedAt:'2026-12-25'}];
const origin={city:'الرياض',country:'السعودية',zone:'Asia/Riyadh'};
const madrid={city:'مدريد',country:'إسبانيا',zone:'Europe/Madrid'};
const location=name=>({name,city:madrid.city,country:madrid.country,address:null,evidence});
function segment(from,to,carrier,alternative,departure,arrival){
 const common={mode:'flight',carrier,serviceNumber:'XY 402',departurePlace:null,arrivalPlace:null,
  departure,arrival,durationMinutes:null,connections:[],price:null,bookingUrl:'https://example.test/book',note:null,evidence};
 return {from,to,recommended:common,alternatives:[{...common,carrier:alternative,departure:null,arrival:null,serviceNumber:null}],note:null};
}
function sample(){
 const hotel=location('Hotel A'),museum=location('Fixed museum'),park=location('Park');
 const nightly={currency:'EUR',amount:100,basis:'estimate',unit:'للغرفة في الليلة',observedAt:'2026-12-25',evidence};
 const options=['Hotel A','Hotel B'].map((name,index)=>({name,recommended:index===0,pricePerNight:index===0?nightly:null,
  area:'وسط المدينة',address:null,room:'غرفة عائلية',note:null,bookingUrl:null,evidence}));
 const entry=(title,start,end,place,details={})=>({title,start,end,place,kind:'activity',description:null,note:null,
  evidence,price:null,from:null,to:null,durationMinutes:null,mode:null,bookingUrl:null,...details});
 const schedule=[
  entry('إلى المتحف','09:30','10:00',null,{kind:'transport',from:hotel,to:museum,mode:'walk'}),
  entry('Fixed museum','10:00','11:00',museum),
  entry('Rest','11:00','11:30',museum,{kind:'rest'}),
  entry('To park','11:30','12:00',null,{kind:'transport',from:museum,to:park}),
  entry('Park visit','12:30','13:00',park)
 ];
 const startDate='2027-05-04',endDate='2027-05-08';
 return {overview:'رحلة عائلية إلى مدريد',question:null,origin,returnCity:origin,period:{startDate,endDate,reason:null},
  stops:[{...madrid,arrivalDate:startDate,departureDate:endDate}],
  outbound:segment(origin,madrid,'Carrier A','Carrier B','2027-05-04T04:00+03:00','2027-05-04T09:00+02:00'),
  return:segment(madrid,origin,'Carrier C','Carrier D','2027-05-08T10:00+02:00','2027-05-08T17:00+03:00'),intercity:[],
  lodging:[{city:madrid.city,options,checkIn:startDate,checkOut:endDate,note:null}],
  days:[{date:'2027-05-05',city:madrid.city,zone:madrid.zone,overnightCity:madrid.city,startPlace:hotel,endPlace:park,
   schedule,optionalIdeas:[entry('Unconfirmed event',null,null,park)],note:null}],
  unresolved:['أسعار الطيران غير محسومة'],notes:['No confirmed booking']};
}
const context={ownedAppointments:[{title:'Fixed museum',place:'Fixed museum',date:'2027-05-05',start:600,durationMinutes:60,zone:madrid.zone,id:'internal'}],
 startDate:'2027-05-04',endDate:'2027-05-08'};
const previous={model:'synthetic',input:JSON.stringify(context),store:false,tools:[{type:'web_search'}],max_tool_calls:40,
 instructions:'old',text:{format:{name:'rihla_reference_general_journey_v4'}}};
const wrap=answer=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
async function checkClock(page){
 const clocks=page.getByTestId('travel-clock');
 assert.deepEqual(await clocks.allTextContents(),['04:00 (UTC+03:00)','09:00 (UTC+02:00)','10:00 (UTC+02:00)','17:00 (UTC+03:00)']);
 // Check painted positions, not just DOM order. Each clock must fit one line.
 const ordered=await clocks.evaluateAll(nodes=>nodes.every(node=>{
  const range=document.createRange();
  const rects=Array.from(node.textContent,(_,i)=>{
   range.setStart(node.firstChild,i);range.setEnd(node.firstChild,i+1);
   return range.getBoundingClientRect();
  });
  return getComputedStyle(node).direction==='ltr'&&rects.every((r,i)=>r.top===rects[0].top&&(!i||r.left>rects[i-1].left)&&r.left>=0&&r.right<=innerWidth);
 }));
 assert.ok(ordered,'clock direction or wrapping');
}
async function exercise(browser,loss,viewport){
 const root=mkdtempSync(join(tmpdir(),'rihla-answer-'));
 const candidate=buildTravelerAnswerCandidate(previous);
 const receipt={receiptId:randomUUID(),scope:'single_operator_test_request',binding:{requestFingerprint:candidate.requestFingerprint},issuedAt:1};
 const bytes=Buffer.from(JSON.stringify(wrap(sample()),null,2));
 const archive=openGeneralOperatorArchive(root);
 archive.write(receipt,bytes,{receivedAt:2});
 const launches=[],writes=[];
 let page,web,clicks=0;
 const button=name=>page.getByRole('button',{name,exact:true});
 async function click(name){await button(name).click();clicks++}
 async function launch(){
  const trips=answerReplay(root,receipt,candidate);
  assert.deepEqual(trips.draft().view.lodging[0].options[0].pricePerNight.evidence,evidence);
  web=await openAnswerReplayWeb(process.argv[2],trips,loss?['save','edit']:[]);
  page=await browser.newPage({serviceWorkers:'block',viewport});
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>console.error(e.message.slice(0,150)));
  page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname)});
  launches.push(web);
  await enterTravelerWeb(page,web);
 }
 async function check(){
  await page.getByTestId('traveler-program').waitFor();
  const content=await page.getByTestId('traveler-program').innerText();
  for(const text of ['رحلة عائلية إلى مدريد','Carrier A','Carrier B','Carrier C','Carrier D','Hotel A','Hotel B','100 EUR','للغرفة في الليلة','تقديري','25 ديسمبر 2026',
   'Fixed museum','10:00','11:00','Rest','To park','Unconfirmed event','أسعار الطيران غير محسومة','No confirmed booking',
   'وسيلة التنقل غير محددة','4 مايو 2027','8 مايو 2027','مشي','طيران','رابط الحجز'])assert.ok(content.includes(text),text);
  assert.doesNotMatch(content,/https?:|Private evidence|\b(?:walk|flight)\b|\d{4}-\d{2}-\d{2}T/i);
  assert.equal(await page.getByTestId('visit-no-photo').count(),0);
  await checkClock(page);
 }
 try{
  const start=performance.now();
  await launch();await check();
  const ms=Math.round(performance.now()-start);
  if(!loss&&process.env.RIHLA_PHONE_PROOF==='1'){
   const card=page.getByTestId('travel-option').first();
   await card.scrollIntoViewIfNeeded();
   console.log('PHONE_'+viewport.width+' '+(await page.screenshot({type:'jpeg',quality:70})).toString('base64'));
  }
  await click('احفظ في رحلاتي');
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  await check();
  assert.deepEqual(web.dropped(),loss?['save']:[]);
  await page.close();await web.close();launches.pop();
  await launch();await click('افتح البرنامج');await check();
  assert.equal(await button('احفظ في رحلاتي').count(),0);
  assert.equal(await page.getByRole('button',{name:/غيّر وقت Fixed museum/}).count(),0);
  await click('غيّر وقت Park visit إلى 12:45');
  await page.getByText(/12:45\u2069 — \u206613:15/).waitFor();
  await check();
  assert.deepEqual(web.dropped(),loss?['edit']:[]);
  await page.close();await web.close();launches.pop();
  await launch();await click('افتح البرنامج');await check();
  await page.getByText(/12:45\u2069 — \u206613:15/).waitFor();
  await page.getByText(/10:00\u2069 — \u206611:00/).waitFor();
  assert.deepEqual(archive.read(receipt).bytes,bytes);
  const actions=writes.filter(p=>p!=='/general/sessions');
  assert.equal(actions.length,2);
  assert.equal(actions[0],'/itineraries/'+receipt.receiptId+'/approve');
  assert.match(actions[1],/^\/trips\/[a-f0-9-]+\/reference-visit-edit\/approve$/);
  console.log({viewport,loss,ms,clicks,saves:1,edits:1,dispatches:0,unchanged:true});
 }catch(error){
  console.error(await page?.locator('body').innerText().then(t=>t.slice(0,350)).catch(()=>''));throw error;
 }finally{
  await page?.close();
  for(const host of launches)await host.close();
  rmSync(root,{recursive:true,force:true});
 }
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{for(const viewport of [{width:360,height:800},{width:390,height:844},{width:410,height:880}])for(const loss of [false,true])await exercise(browser,loss,viewport)}finally{await browser.close()}
