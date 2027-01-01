import {chromium} from 'playwright-core';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {checkReceiptOutage} from './check-receipt-outage.mjs';
import {DatabaseSync} from 'node:sqlite';
import {ownerSession} from './general-owner.mjs';
import {openTestAnswerOperator} from './test-answer-library.mjs';
import {startGeneralOperator,enterTravelerWeb} from './general-browser.mjs';
import {openGeneralOperatorArchive} from '../../server/reference-general-operator-archive.mjs';
import {jsonHash} from '../../server/reference-general-rehearsal-record.mjs';
import {generalOperatorLaunchOptions} from '../../scripts/research-general-operator-web.mjs';
import {syntheticTravelerAnswerTransport} from '../../scripts/research-general-traveler-answer-fixture.mjs';
const protectedOnly=process.argv.includes('--protected-only');
const untimed=protectedOnly||process.argv.includes('--untimed-archive');
const official=process.argv.includes('--test-answer');
const supportsOptions=!process.argv.includes('--legacy-server');
const exerciseOptions=supportsOptions&&!official;
const activities=exerciseOptions&&process.argv.includes('--activities');
const edits=(exerciseOptions?3:1)+(activities?3:0);
const stored=process.argv.includes('--stored-prado');
const broken=process.argv.includes('--broken-photo');
if(broken&&!stored)throw new Error('--broken-photo requires --stored-prado');
if(stored&&!activities)throw new Error('--stored-prado requires --activities');
const withLibrary=stored||activities&&process.argv.includes('--library');
const photos=stored?await import('./test-stored-prado.mjs'):await import('./test-answer-library.mjs');
const {source,testLibrary,testPhoto,checkPhoto}=photos;
const bilingual=process.argv.includes('--bilingual-landmark');
if(bilingual&&(!activities||withLibrary))throw new Error('Use --activities alone with --bilingual-landmark');
const museumName=bilingual?'متحف برادو (Museo Nacional del Prado)':(photos.venueName??'Fixed museum');
const wishes=activities?'أسبوع في مدريد من 4 إلى 8 مايو':'رحلة عائلية هادئة مع متاحف';
const evidence=[{claim:'Private evidence claim',basis:'published',url:withLibrary?source:'https://example.test/price',excerpt:'Private evidence excerpt',observedAt:'2026-12-25'}];
const origin={city:'الرياض',country:'السعودية',zone:'Asia/Riyadh'};
const madrid={city:'مدريد',country:'إسبانيا',zone:'Europe/Madrid'};
const location=name=>({name,city:madrid.city,country:madrid.country,address:null,evidence});
function segment(from,to,carrier,alternative,departure,arrival){
 const common={mode:'flight',carrier,serviceNumber:'XY 402',departurePlace:null,arrivalPlace:null,
  departure,arrival,durationMinutes:null,connections:[],price:null,bookingUrl:'https://example.test/book',note:null,evidence};
 if(carrier==='Carrier A'){
  common.departurePlace={name:'Airport',address:'Terminal 3',city:from.city,country:from.country,evidence};
  common.arrivalPlace={name:'Arrival airport',address:'Terminal 4',city:to.city,country:to.country,evidence};
 }
 const other={...common,carrier:alternative,departure:null,arrival:null,serviceNumber:null};
 if(exerciseOptions&&alternative==='Carrier B')other.arrival='2027-05-05T10:30+02:00';
 if(exerciseOptions&&alternative==='Carrier D')other.price={currency:'SAR',amount:90,basis:'estimate',unit:'للشخص',observedAt:'2026-12-25',evidence};
 return {from,to,recommended:common,alternatives:[other],note:null};
}
function sample(){
 const hotel=location('Hotel A'),museum=location(museumName),park=location('Park');
 if(bilingual)museum.address='Paseo del Prado s/n, 28014 Madrid';
 const nightly={currency:'EUR',amount:100,basis:'estimate',unit:'للغرفة في الليلة',observedAt:'2026-12-25',evidence};
 const options=['Hotel A','Hotel B'].map((name,index)=>({name,recommended:index===0,pricePerNight:{...nightly,amount:index===0?100:125},
  area:'وسط المدينة',address:null,room:'غرفة عائلية',note:null,bookingUrl:null,evidence}));
 const entry=(title,start,end,place,details={})=>({title,start,end,place,kind:'activity',description:null,note:null,
  evidence,price:null,from:null,to:null,durationMinutes:null,mode:null,bookingUrl:null,...details});
 const schedule=[
  entry('إلى المتحف','09:30','10:00',location('Meeting desk'),{kind:'transport',
   from:{...hotel,address:'North door'},to:{...museum,address:'Gate B'},mode:'walk'}),
  entry('Fixed museum','10:00','11:00',museum,{price:{
   currency:'EUR',amount:0,basis:'published',unit:'للشخص',observedAt:'2026-12-25',evidence}}),
  entry('Rest','11:00','11:30',museum,{kind:'rest'}),
  entry('To park','11:30','12:00',null,{kind:'transport',from:museum,to:park}),
  entry('Park visit',untimed?null:'12:30',untimed?null:'13:00',park)
 ];
 const optionalIdeas=untimed&&process.argv.includes('--no-alternative')?[]:[entry('Unconfirmed event',null,null,park)];
 if(activities){
  schedule.push(entry('[Gallery](https://example.test/gallery)','14:00','14:30',park),entry('River','15:00','15:30',park));
  optionalIdeas.push(entry('Unconfirmed event II',null,null,park),entry('Clash','10:15','10:45',museum));
 }
 const startDate='2027-05-04',endDate='2027-05-08';
 return {overview:'رحلة عائلية إلى مدريد',question:null,origin,returnCity:origin,period:{startDate,endDate,reason:null},
  stops:[{...madrid,arrivalDate:startDate,departureDate:endDate}],
  outbound:segment(origin,madrid,'Carrier A','Carrier B','2027-05-04T04:00+03:00','2027-05-04T09:00+02:00'),
  return:segment(madrid,origin,'Carrier C','Carrier D','2027-05-08T10:00+02:00','2027-05-08T17:00+03:00'),intercity:[],
  lodging:[{city:madrid.city,options,checkIn:startDate,checkOut:endDate,note:null}],
  days:[{date:'2027-05-05',city:madrid.city,zone:madrid.zone,overnightCity:madrid.city,startPlace:hotel,endPlace:park,
   schedule:protectedOnly?[schedule[1]]:schedule,optionalIdeas:protectedOnly?[]:optionalIdeas,note:null}],
  unresolved:['أسعار الطيران غير محسومة'],notes:['No confirmed booking']};
}
const model='gpt-test-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
function operator(directory,libraryIndex,owner){
 const now=Date.now();
 const response={id:'web-synthetic',status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(sample())}]}],
  usage:{input_tokens:100,output_tokens:200,input_tokens_details:{cached_tokens:0},output_tokens_details:{reasoning_tokens:20}}};
 let bytes=Buffer.from(JSON.stringify(response,null,2));
 let calls=0;
 const grant={storageDirectory:directory,ownerId:owner,model,scope:'operator_test',grantId:randomUUID(),decisionRef:'synthetic-web',
  ratesFingerprint:jsonHash(rates),approvedAt:now-10000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,
  totalMicros:10000000,timeoutMs:900000,requestFingerprints:null,inputTokenAllowance:500000};
 const setup=official?generalOperatorLaunchOptions(['--test-answer',directory],{CHROME_BIN:process.env.CHROME_BIN,RIHLA_GENERAL_OWNER_ID:owner}):null;
 const settings=openTestAnswerOperator(directory,{libraryIndex,model,testOnly:true,travelerAnswer:true,grant,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  ...setup?.options,
  testTransport:async(body,callbacks)=>{
   assert.equal(++calls,1);
   assert.equal(body.text.format.name,'rihla_traveler_answer_v1');
   if(official){
    const raw=await syntheticTravelerAnswerTransport(body,callbacks);
    bytes=Buffer.from(JSON.stringify(raw,null,2));
    return raw;
   }
   callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});
   return response;
  }});
 return {settings,verify(requestId){
  assert.equal(calls,1);
  const database=new DatabaseSync(join(directory,'general-operator-test.sqlite'),{readOnly:true});
  try{
   const rows=database.prepare('SELECT owner_id,body FROM owned_trips').all();
   assert.equal(rows.length,1);assert.equal(rows[0].owner_id,owner);
   const record=JSON.parse(rows[0].body);
   assert.equal(record.schemaVersion,6);assert.equal(record.trip.requestId,requestId);
   assert.equal(record.trip.revision,2+edits);assert.equal(record.trip.edits.length,edits);
   const receipt=JSON.parse(database.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(requestId).receipt);
   assert.deepEqual(openGeneralOperatorArchive(directory).read(receipt).bytes,bytes);
  }finally{database.close()}
 }};
}
async function checkBookingSelection(page,click){
 for(const [choice,label,note] of [['طيران','تفاصيل الطيران المحجوز','XY'],['فندق','تفاصيل الفندق المحجوز','ABC']]){
  const field=page.getByRole('textbox',{name:label,exact:true});
  await click(choice);
  await click(field,note);
  await click(choice);
  await field.waitFor({state:'hidden'});
  await click(choice);
  assert.equal(await field.inputValue(),note);
  await click(choice);
  await field.waitFor({state:'hidden'});
 }
 await click('موعد ثابت');
 await click('أكتب');
 const summary=page.getByRole('button',{name:/عندك شيء محجوز.*موعد ثابت/});
 await summary.waitFor();
 assert.doesNotMatch(await summary.innerText(),/طيران|فندق/);
 await click('أختار');
}
async function reviewFlexibleFixed(page,click,action){
 await click('مرن');
 const remove=page.getByRole('button',{name:'احذفه',exact:true});
 await remove.waitFor();
 const slot=page.getByText(/5 مايو 2027.*10:00.*11:00/);
 await slot.waitFor();
 assert.equal(await page.getByText(/خارج تواريخ الرحلة/).count(),0);
 assert.equal(await page.getByRole('button',{name:'+ أضف موعدًا ثابتًا',exact:true}).count(),0);
 await click('أكتب');
 await click(page.getByRole('textbox',{name:'رغباتك وقيود الرحلة'}),'رحلة عائلية مرنة');
 await click(page.getByRole('button',{name:/عندك شيء محجوز.*موعد ثابت/}));
 await slot.waitFor();
 if(action==='remove'){
  await click(remove);
  await slot.waitFor({state:'hidden'});
 }
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
}
async function submit(page,click,flexible){
 const fill=(name,value)=>click(page.getByRole('textbox',{name,exact:true}),value);
 await click('ابدأ');
 await page.getByText('وين ودّك تروح؟').waitFor();
 if(process.env.RIHLA_PHONE_PROOF==='1'&&page.viewportSize().width===390)console.log('ENTRY '+(await page.screenshot({type:'jpeg',quality:60})).toString('base64'));
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const suggest=page.getByRole('button',{name:'اقترح البرنامج',exact:true});
 const first=await suggest.boundingBox();
 assert.ok(first.y>=0&&first.y+first.height<=page.viewportSize().height);
 await click('مدريد');
 await fill('مدينة المغادرة','الرياض');
 await click('أكتب');
 if(exerciseOptions){
  await fill('رغباتك وقيود الرحلة','نسافر دبي بعد أسبوع بدون أطفال');
  await page.getByRole('button',{name:/كم المدة.*غير محدد/}).waitFor();
  await page.getByRole('button',{name:/من معك.*غير محدد/}).waitFor();
  await fill('رغباتك وقيود الرحلة','مع أصدقائي');
  await page.getByRole('button',{name:/من معك.*أصدقاء/}).waitFor();
  await fill('رغباتك وقيود الرحلة','أسبوع في مدريد مع العائلة من 4 إلى 8 مايو، بدون متاحف ولا هدوء');
  await page.getByText(/4–8 مايو · السنة غير محددة/).first().waitFor();
  await page.getByRole('button',{name:/من معك.*عائلة/}).waitFor();
  await page.getByRole('button',{name:/وش تحب.*غير محدد/}).waitFor();
  await click(page.getByRole('button',{name:/تاريخ السفر.*السنة غير محددة/}));
  await page.getByRole('button',{name:'2027-05-04',exact:true}).waitFor();
  await click(page.getByRole('button',{name:/^تأكيد 4 مايو 2027/}));
  await page.getByRole('button',{name:/تاريخ السفر.*8 مايو 2027/}).waitFor();
  await page.getByText(/المدة حسب التواريخ المحددة.*5 أيام.*7 أيام/).waitFor();
 }
 await fill('رغباتك وقيود الرحلة',wishes);
 await click('أختار');
 assert.equal(await page.getByRole('textbox',{name:'مدينة المغادرة'}).inputValue(),'الرياض');
 if(!exerciseOptions)await click('تاريخ محدد');
 if(!exerciseOptions)for(const day of ['2027-05-04','2027-05-08']){
  const target=page.getByRole('button',{name:day,exact:true});
  for(let n=0;n<6&&!await target.count();n++)await click('الشهر التالي');
  await click(day);
 }
 await click('عائلة');
 await click('زيادة الأطفال');
 await page.getByText(/عمر الطفل 1 · ؟/).waitFor();
 await click('موعد ثابت');
 await click('+ أضف موعدًا ثابتًا');
 await fill('اسم الموعد','Fixed museum');await fill('المكان',museumName);
 await click(page.getByText(/^اليوم 2 ·/));
 await click(page.getByRole('radiogroup',{name:'الوقت: الساعة',exact:true}).getByRole('radio',{name:'الساعة 10',exact:true}));
 await click('أضفه');
 if(activities)await checkBookingSelection(page,click);
 if(flexible)await reviewFlexibleFixed(page,click,flexible);
 const last=await suggest.boundingBox();
 assert.ok(last.y>=0&&last.y+last.height<=page.viewportSize().height);
 const start=performance.now();
 if(flexible){
  // Arm the listener just before the click so form entry never consumes the response timeout.
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.request().method()==='POST'&&r.url().endsWith('/general/preview')),
   click('اقترح البرنامج')
  ]);
  assert.ok(response.ok());
 }else await click('اقترح البرنامج');
 return start;
}
async function checkTransferClock(card){
 const ordered=await card.evaluate(node=>{
  const text=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  function position(part){
   text.currentNode=node;
   while(text.nextNode()){
    const start=text.currentNode.data.indexOf(part);
    if(start<0)continue;
    range.setStart(text.currentNode,start);
    range.setEnd(text.currentNode,start+part.length);
    return range.getBoundingClientRect();
   }
  }
  const first=position('09:30'),last=position('10:00');
  return first?.right<last?.left&&first.top===last.top;
 });
 assert.ok(ordered,'transfer clock direction or wrapping');
}
async function checkClock(page){
 const clocks=page.getByTestId('travel-clock');
 const expected=['04:00 (UTC+03:00)','09:00 (UTC+02:00)','10:00 (UTC+02:00)','17:00 (UTC+03:00)'];
 if(exerciseOptions)expected.splice(2,0,'10:30 (UTC+02:00)');
 assert.deepEqual(await clocks.allTextContents(),expected);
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
async function checkLandmark(program){
 const photosInDay=program.getByTestId('v32-photo-prado');
 await photosInDay.first().waitFor();
 assert.equal(await photosInDay.count(),2);
 for(const card of await photosInDay.all()){
  assert.ok((await card.innerText()).includes('Emilio J. Rodríguez Posada'));
  await card.locator('img').evaluate(node=>node.decode());
 }
}
// Lose the real readback only after the disposable operator has answered.
// This does not supply a response or replace the browser-to-host connection.
const repeated=process.argv.includes('--recheck-receipt');
async function exercise(browser,loss,viewport,{owner='web-owner',sharedIndex,afterOpen,flexible}={}){
 const root=mkdtempSync(join(tmpdir(),'rihla-answer-'));
 const libraryIndex=sharedIndex??(withLibrary?testLibrary(root,madrid.city,madrid.country):undefined);
 const fixture=operator(root,libraryIndex,owner);
 let settings=fixture.settings,access=settings.access,requestId,available=withLibrary;
 const launches=[],writes=[],inputs=[];
 let page,web,submittedAt,clicks=0;
 const button=name=>page.getByRole('button',{name,exact:true});
 async function click(target,value){
  const control=typeof target==='string'?button(target):target;
  if(value===undefined)await control.click();
  else await control.fill(value);
  clicks++;
 }
 const timings=[];
 function commitWithOutage(label,save=false,single=false){
  return checkReceiptOutage({page,click,writes,label,save,repeated:loss&&repeated,single:loss&&single,timings});
 }
 async function launch(){
  if(requestId){
   settings=openTestAnswerOperator(root,{testOnly:true,travelerAnswer:true,model,reopen:true,recoveryOnly:true,libraryIndex});
   access=settings.access;
  }
  web=await startGeneralOperator(process.argv[2],{...settings,owner,requestId,recoveryOnly:!!requestId},
   {dropStages:loss?['run','save','edit','option','remove_activity','replace_activity']:[]});
  page=await browser.newPage({serviceWorkers:'block',viewport});
  if(withLibrary)await testPhoto(page,loss);
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>console.error(e.message.slice(0,150)));
  page.on('request',r=>{
   if(r.method()==='POST')writes.push(new URL(r.url()).pathname);
   if(r.url().endsWith('/general/preview'))inputs.push(r.postDataJSON().input);
  });
  launches.push(web);
  const session=page.waitForResponse(r=>r.url().endsWith('/general/sessions')).then(r=>r.json());
  await enterTravelerWeb(page,web);
  const initial=await session;
  if(requestId)assert.equal(initial.requestId,requestId);
  else{
   requestId=initial.requestId;
   submittedAt=await submit(page,click,flexible);
  }
 }
 async function activityFlow(){
  await button('غيّر وقت Gallery إلى 14:15').waitFor();
  assert.equal(await page.getByRole('button',{name:/https?:/i}).count(),0);
  await click('تعديل River');
  await click('احذف River');
  const review=page.getByTestId('activity-review');
  await review.waitFor();
  assert.doesNotMatch(await review.innerText(),/لم يرد برنامج لهذه الفترة|أوقات السفر غير محسومة/);
  await click('إلغاء التعديل');
  await button('احذف River').waitFor();
  const removed=page.getByText('حُذفت الزيارة من البرنامج. راجع التنقلات المتبقية.',{exact:true});
  assert.equal(await removed.count(),0);
  await click('تعديل Gallery');
  await click('استبدل Gallery');
  await click('عاين Clash');
  await page.getByText(/يتداخل وقت البديل مع «Fixed museum» من 10:00 إلى 11:00/).waitFor();
  assert.equal(await button('اعتمد الاستبدال').count(),0);
  await click('عاين Unconfirmed event');
  await page.getByText(/راجع توقيت النشاط البديل.*Unconfirmed event/).first().waitFor();
  assert.equal(await page.getByText(/راجع توقيت النشاط البديل.*Gallery/).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await commitWithOutage('اعتمد الاستبدال');
  await click('تعديل Unconfirmed event');
  await click('استبدل Unconfirmed event');
  await click('عاين Unconfirmed event II');
  await review.waitFor();
  const warnings=await review.innerText();
  assert.match(warnings,/راجع توقيت النشاط البديل.*Unconfirmed event II/);
  assert.match(warnings,/راجع التنقل من وإلى النشاط البديل.*Unconfirmed event II/);
  assert.doesNotMatch(warnings,/التوقيت غير محسوم|لم يرد برنامج لهذه الفترة/);
  await commitWithOutage('اعتمد الاستبدال');
  await button('تعديل Unconfirmed event II').waitFor();
  await click('تعديل River');
  await click('احذف River');
  await commitWithOutage('تأكيد حذف الزيارة');
  await button('تأكيد حذف الزيارة').waitFor({state:'detached'});
  assert.equal(await button('تعديل River').count(),0);
  await removed.waitFor();
  await page.getByText(/بعد حذف الزيارة/).first().waitFor();
  await click('ملخص الأيام');
  assert.equal(await removed.count(),0);
  await click('عرض اليوم 1');
 }
 async function check(returnUnknown=false){
  await page.getByTestId('traveler-program').waitFor();
  if(await button('ملخص الأيام').count())await click('ملخص الأيام');
  const program=page.getByTestId('traveler-program');
  if(activities)assert.equal(await program.getByTestId('proposed-dates').count(),0);
  const summary=await program.innerText();
  if(!official){
   await checkClock(page);
   assert.ok(summary.includes('6 ساعات'));
   const flight=await program.getByTestId('travel-option').first().innerText();
   assert.ok(flight.includes('من · Airport · Terminal 3 · الرياض · السعودية'));
   assert.ok(flight.includes('إلى · Arrival airport · Terminal 4 · مدريد · إسبانيا'));
  }
  await click(official?'عرض اليوم 2':'عرض اليوم 1');
  assert.equal(await page.getByTestId('travel-option').count(),0);
  assert.equal(await page.getByRole('button',{name:/^(تعديل|احذف|استبدل) Fixed museum/}).count(),0);
  if(withLibrary)await checkPhoto(page,available,loss);
  if(bilingual)await checkLandmark(program);
  const content=summary+' '+await program.innerText();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(official){
   for(const label of ['Fixed museum','زيارة مرنة تجريبية','ناقل تجريبي أ','مبيت تجريبي ب'])assert.ok(content.includes(label),label);
   return;
  }
  await checkTransferClock(program.getByTestId('schedule-entry').first());
  const leg=await program.getByTestId('schedule-entry').first().innerText();
  assert.ok(leg.includes('من · Hotel A · North door · مدريد · إسبانيا'));
  const museum=sample().days[0].schedule[1].place.name;
  assert.ok(leg.includes('إلى · '+museum+' · Gate B · مدريد · إسبانيا'));
  const fixedCard=await program.getByTestId('schedule-entry').nth(1).innerText();
  assert.ok(fixedCard.includes('Fixed museum'));
  // Check the specific cards, not the summary (100 EUR also contains "0 EUR").
  const entries=program.getByTestId('schedule-entry');
  const zero=entries.nth(1).getByTestId('listed-price');
  assert.equal(await zero.count(),1);
  assert.match(await zero.innerText(),/^0 EUR.*للشخص.*منشور.*25 ديسمبر 2026/u);
  const unknown=entries.filter({hasText:'Park visit'});
  assert.equal(await unknown.count(),1);
  assert.equal(await unknown.getByTestId('listed-price').count(),0);
  // This fixture has no numbers except visit times and time-edit controls.
  const parkText=(await unknown.innerText()).replace(/\p{Nd}{1,2}:\p{Nd}{2}/gu,'');
  assert.doesNotMatch(parkText,/\p{Nd}|\p{Sc}|\b[A-Z]{3}\b|سعر|تكلفة|للشخص|مجاني|ريال|يورو|دولار/u);
  assert.doesNotMatch(fixedCard,/المدة غير محددة/);
  assert.ok(leg.includes('Meeting desk'));
  for(const text of ['رحلة عائلية إلى مدريد','Carrier A','Carrier B','Carrier C','Carrier D','Hotel A','Hotel B','100 EUR','للغرفة في الليلة','تقديري','25 ديسمبر 2026',
   'Fixed museum','10:00','11:00','Rest','To park','Unconfirmed event','أسعار الطيران غير محسومة','No confirmed booking',
   'لم يرد برنامج لهذه الفترة · 6 مايو 2027 · '+(returnUnknown?'8':'7')+' مايو 2027','وسيلة التنقل غير محددة','4 مايو 2027','8 مايو 2027','مشي','طيران','رابط الحجز'])assert.ok(content.includes(text),text);
  assert.doesNotMatch(content,/https?:|Private evidence|\b(?:walk|flight)\b|\d{4}-\d{2}-\d{2}T/i);
  assert.equal(await page.getByTestId('visit-no-photo').count(),0);
 }
 const optionButtons=()=>page.getByRole('button',{name:/راجع اختيار/});
 async function checkDraft(){
  await launch();
  await page.getByTestId('traveler-program').waitFor();
  const ms=Math.round(performance.now()-submittedAt);
  if(!loss&&process.env.RIHLA_PHONE_PROOF==='1'&&viewport.width===320)console.log('SUMMARY '+(await page.screenshot({type:'jpeg',quality:60})).toString('base64'));
  const throughSubmit=clicks;
  assert.equal(inputs.length,1);
  assert.equal(inputs[0].travelerScenario.preferences,wishes);
  assert.equal(inputs[0].libraryKnowledge,undefined);
  assert.equal(inputs[0].destination,madrid.city);
  if(activities){assert.equal(inputs[0].durationDays,undefined);assert.equal(inputs[0].endDate,'2027-05-08')}
  assert.equal(inputs[0].travelers.children,1);
  assert.equal(inputs[0].activityPreferences?.childAges,undefined);
  const footer=await button('احفظ في رحلاتي').boundingBox();
  assert.ok(footer&&footer.y+footer.height<=viewport.height);

  await check();
  if(!loss&&process.env.RIHLA_PHONE_PROOF==='1'){
   await click('ملخص الأيام');
   const card=page.getByTestId('travel-option').first();
   await card.scrollIntoViewIfNeeded();
   console.log('PHONE_'+viewport.width+' '+(await page.screenshot({type:'jpeg',quality:70})).toString('base64'));
  }
  assert.equal(await optionButtons().count(),0);
  return {ms,throughSubmit};
 }
 async function saveAndOpen(){
  const verifyDrop=await commitWithOutage('احفظ في رحلاتي',true,true);
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  verifyDrop();
  await check();
  assert.deepEqual(web.dropped(),loss?['run','save']:[]);
  if(!official)assert.deepEqual(access.forOwner(owner).trips.list()[0].view.lodging[0].options[0].pricePerNight.evidence,evidence);
  assert.equal(access.forOwner('another-owner').trips.list().length,0);
  assert.equal((await ownerSession(access,owner,undefined,true)).previousOrigin,origin.city);
  assert.equal((await ownerSession(access,'another-owner',undefined,true)).previousOrigin,null);
  await page.close();await web.close();launches.pop();access.close();access=null;
  await launch();
  // Hold the first read, without replacing its response or changing the host.
  const loading=page.getByTestId('program-loading');
  let release;
  const held=new Promise(resolve=>{release=resolve});
  await page.route('**/trips/*/model',async route=>{await held;await route.continue()},{times:1});
  try{
   await page.getByText('مسودة محفوظة · لم تُعتمد',{exact:true}).waitFor();
   await page.getByText('4 – 8 مايو 2027',{exact:false}).first().waitFor();
   await click('افتح البرنامج');
   await loading.waitFor();
  }finally{release()}
  await check();
  assert.equal(await loading.count(),0);
  assert.equal(await button('احفظ في رحلاتي').count(),0);
  assert.equal(await page.getByRole('button',{name:/غيّر وقت Fixed museum/}).count(),0);
 }
 async function checkRejectedFlight(){
  const refusal=page.waitForResponse(r=>r.url().endsWith('/general/trips/edit-preview')&&r.status()===409);
  await click('راجع اختيار Carrier B');
  const payload=await (await refusal).json();
  const message=page.getByText(/يتعارض وقت السفر مع/);
  await message.waitFor();
  if(payload.conflicts||process.argv.includes('--expect-conflicts')){
   assert.deepEqual(payload.conflicts,[{code:'SELECTED_TRAVEL_ACTIVITY_CONFLICT',id:'day-1-entry-2'}]);
   assert.match(await message.innerText(),/«Fixed museum» في اليوم 1 من 10:00 إلى 11:00/);
  }else assert.match(await message.innerText(),/جدول الرحلة/);
  assert.equal(await button('اعتمد الاختيار').count(),0);
 }
 async function editSaved(){
  const changed=official?/11:30. — .12:30/:/12:45. — .13:15/;
  const verifyDrop=await commitWithOutage(official?'غيّر وقت زيارة مرنة تجريبية إلى 11:30':'غيّر وقت Park visit إلى 12:45',false,true);
  await page.getByText(changed).first().waitFor();
  verifyDrop();
  await check();
  await click('ملخص الأيام');
  if(!supportsOptions)assert.equal(await optionButtons().count(),0);
  if(exerciseOptions){
   await page.getByText(/غرفة واحدة للمقارنة فقط.*400 EUR/).waitFor();
   await checkRejectedFlight();
   await click('راجع اختيار Hotel B');
   await page.getByText(/أعلى بمقدار 100 EUR/).waitFor();
   await page.getByText('لا يشمل الطيران والمبيت',{exact:true}).first().waitFor();
   await click('إلغاء الاختيار');
   for(const [name,note] of [['Hotel B','راجع الانتقالات من وإلى المبيت المختار'],['Carrier D','راجع توقيت الانتقال مع رحلة السفر المختارة']]){
    await click('راجع اختيار '+name);
    await page.getByText(note).first().waitFor();
    if(name==='Carrier D')await page.getByText('270 SAR',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await commitWithOutage('اعتمد الاختيار');
    await button('راجع اختيار '+name).waitFor({state:'detached'});
    await page.getByText('حُفظ الاختيار دون حجز.').waitFor();
   }
   await check(true);
   if(activities)await activityFlow();
   else if(process.argv.includes('--prior-server'))assert.equal(await button('تعديل Park visit').count(),0);
  }
  return changed;
 }
 async function checkReopened(changed){
  const expected=exerciseOptions?['edit','option']:['edit'];
  if(activities)expected.push('replace_activity','remove_activity');
  assert.deepEqual(web.dropped(),loss?expected:[]);
  await page.close();await web.close();launches.pop();access.close();access=null;
  // A failed library on restart must not prevent reading the edited trip.
  if(withLibrary&&loss){libraryIndex.close();available=false}
  await launch();await click('افتح البرنامج');await check(exerciseOptions);
  if(stored&&available&&!broken&&!sharedIndex)await photos.checkRevoked(page,libraryIndex);
  await page.getByText(changed).first().waitFor();
  await page.getByText(/10:00\u2069 — \u206611:00/).waitFor();
  if(exerciseOptions){
   const [trip]=access.forOwner(owner).trips.list();
   if(activities){
    const [day]=trip.view.days;
    assert.deepEqual(day.schedule.map(e=>e.title),['إلى المتحف','Fixed museum','Rest','To park','Park visit','Unconfirmed event II']);
    assert.equal(day.schedule.at(-1).start,null);
    assert.equal(day.schedule.at(-1).end,null);
    assert.deepEqual(day.optionalIdeas.map(e=>e.title),['Unconfirmed event','Clash']);
    assert.equal(day.schedule[3].start,'11:30');
    await button('تعديل Unconfirmed event II').waitFor();
    assert.equal(await button('تعديل River').count(),0);
   }
   assert.equal(trip.view.return.selectedOption.carrier,'Carrier D');
   assert.equal(trip.view.return.recommended.carrier,'Carrier C');
   const [stay]=trip.view.lodging;
   assert.equal(stay.selectedOptionId,stay.options[1].id);
   assert.equal(stay.options[0].recommended,true);
   await click('ملخص الأيام');
   await button('راجع اختيار Hotel A').waitFor();
   await button('راجع اختيار Carrier C').waitFor();
  }
 }
 function checkWrites(){
  fixture.verify(requestId);
  const actions=writes.filter(p=>p!=='/general/sessions');
  assert.deepEqual(actions.splice(0,3),['/general/preview','/general/finalize','/general/run']);
  if(exerciseOptions){
   const preview='/general/trips/edit-preview',approve='/general/trips/edit-approve';
   const sequence=[preview,preview,preview,approve,preview,approve];
   if(activities)sequence.push(preview,preview,preview,approve,preview,approve,preview,approve);
   assert.deepEqual(actions.splice(2),sequence);
  }
  assert.equal(actions.length,2);
  assert.equal(actions[0],'/itineraries/'+requestId+'/approve');
  assert.match(actions[1],/^\/trips\/[a-f0-9-]+\/reference-visit-edit\/approve$/);
 }
 try{
  if(flexible){
   await launch();
   const preview=inputs[0];
   assert.equal(inputs.length,1);
   assert.equal(preview.startDate,undefined);
   assert.equal(preview.endDate,undefined);
   assert.equal(preview.travelerScenario.preferences,'رحلة عائلية مرنة');
   const expected={title:'Fixed museum',place:museumName,date:'2027-05-05',start:600,duration:60};
   assert.deepEqual(preview.fixedAppointments??[],flexible==='keep'?[expected]:[]);
   console.log('Flexible appointment',viewport.width,flexible,'OK');
   return;
  }
  if(untimed){
   await launch();
   await page.getByTestId('traveler-program').waitFor();
   await page.close();await web.close();launches.pop();access.close();access=null;
   await verifyUntimedArchive(browser,root,owner);
   return;
  }
  const {ms,throughSubmit}=await checkDraft();
  await saveAndOpen();
  if(afterOpen)await afterOpen(page,libraryIndex);
  const prior=stored&&!broken?await photos.currentPhoto(page):null;
  const changed=await editSaved();
  if(prior)await photos.checkRetired(page,prior);
  await checkReopened(changed);
  checkWrites();
  if(repeated&&loss)assert.equal(timings.length,edits+1);
  console.log({official,withLibrary,stored,broken,bilingual,viewport,loss,tableMs:ms,throughSubmit,interactions:clicks,ownedTrips:1,revision:2+edits,edits,syntheticCalls:1,paidCalls:0,unchanged:true});
 }catch(error){
  console.error(await page?.locator('body').innerText().then(t=>t.slice(0,350)).catch(()=>''));throw error;
 }finally{
  await page?.close();
  for(const host of launches)await host.close();
  access?.close();
  if(available&&!sharedIndex)libraryIndex.close();
  rmSync(root,{recursive:true,force:true});
 }
}
async function verifyUntimedArchive(browser,store,owner){
 const {checkArchiveMatrix,checkAllArchives}=await import('./check-private-answer.mjs');
 const {readGeneralOperatorStore}=await import('../../scripts/research-general-operator-readback.mjs');
 const [claim]=readGeneralOperatorStore(store,owner,{testOnly:true}).claims;
 const directory=mkdtempSync(join(tmpdir(),'rihla-untimed-'));
 const kind=process.argv.includes('--no-alternative')?'remove_activity':'replace_activity';
 try{
  if(protectedOnly){
   const summary=await checkAllArchives({store,owner,browser,site:process.argv[2],testOnly:true},directory);
   assert.equal(summary.status,'passed');
   assert.deepEqual(summary.results,[{ordinal:1,status:'passed',cases:6,passed:6,edited:0,noCandidate:6}]);
   console.log(JSON.stringify(summary));
   return;
  }
  const cases=await checkArchiveMatrix({store,owner,browser,site:process.argv[2],testOnly:true,
   requestId:claim.requestId,digest:claim.original.sha256},directory);
  assert.equal(cases.length,6);
  for(const row of cases){
   assert.equal(row.status,'passed');
   assert.ok(row.sourceUnchanged&&row.archiveUnchanged&&row.claimLedgerUnchanged);
   assert.equal(row.proof.editKind,kind);
   assert.deepEqual(row.proof.losses,row.lost?['save',kind]:[]);
   assert.equal(row.proof.rejected,0);
   console.log(JSON.stringify({kind,width:row.viewport.width,lost:row.lost,clicks:row.proof.journeyClicks,tableMs:row.proof.tableMs}));
  }
 }finally{rmSync(directory,{recursive:true,force:true})}
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 if(process.argv.includes('--check-flexible-fixed')){
  assert.ok(activities&&!withLibrary&&!untimed);
  for(const width of [320,360,390]){
   for(const flexible of ['keep','remove'])await exercise(browser,false,{width,height:800},{flexible});
  }
 }else if(untimed){
  assert.ok(!official&&!activities&&!withLibrary);
  await exercise(browser,false,{width:390,height:844});
 }else if(process.argv.includes('--shared-photo')){
  assert.ok(stored&&!broken,'Shared check requires --activities --stored-prado with a valid photo');
  await exercise(browser,false,{width:360,height:800},{
   afterOpen:(first,sharedIndex)=>exercise(browser,false,{width:390,height:844},{
    owner:'second-traveler',sharedIndex,afterOpen:second=>photos.checkIsolation(first,second)
   })
  });
 }else{
  for(const viewport of [{width:360,height:800},{width:390,height:844},{width:320,height:740}]){
   for(const loss of [false,true])await exercise(browser,loss,viewport);
  }
 }
}finally{await browser.close()}
