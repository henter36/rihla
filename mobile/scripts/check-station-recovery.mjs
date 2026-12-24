// Run with a traveler-live-rehearsal web export and the CAL07 repair host.
// Always create disposable, synthetic V3 recordings. No real pilot directory,
// original receipt, model, or provider environment is read by this test.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {calibrationCase} from '../../server/reference-whole-calibration-cases.mjs';
import {createCal07RepairServer} from '../../server/reference-whole-device-fixture.mjs';
import {calibrationTestClaims} from '../../tests/helpers/traveler-calibration-cases.mjs';
import {createCal07RepairFixture} from '../../tests/helpers/cal07-excursion.mjs';
import {openLocalWeb,bindSession} from './launch-traveler-calibration.mjs';
import {bindCase} from './traveler-web-metrics.mjs';

const item=calibrationCase('TYO-CAL-07-20270318');
const at=(day,time)=>day.date+'T'+time+':00+09:00';
function leg(day,n,fromId,toId,start,end,durationMinutes){
 return {...day.legs[0],id:day.id+'-l'+n,fromId,toId,departAt:at(day,start),arriveAt:at(day,end),durationMinutes};
}
function addVisit(day){
 const second={...day.visits[0],id:day.id+'-ex',title:'زيارة ثانية',start:780};
 day.visits.push(second);
 day.legs[1].toId=second.id;
 day.legs.push(leg(day,3,second.id,day.id+':end','14:00','14:15',15));
}
function train(segment,day,from,to,start,end){
 segment.fromPlace.name=from;
 segment.toPlace.name=to;
 Object.assign(segment,{departAt:at(day,start),arriveAt:at(day,end),durationMinutes:55,
  timing:{basis:'model_estimate',citations:[]},duration:{basis:'model_estimate',citations:[]}});
}
function stationDay(raw,scenario){
 const j=raw.journey,[base,away]=j.stops,[,out,back]=j.travelSegments;
 const days=raw.days,d=days[5];
 Object.assign(days[2],{startPlace:days[1].startPlace,endPlace:days[1].endPlace,city:base.city});
 j.dayBindings[2].stopId=base.id;
 Object.assign(away,{arrivalDate:d.date,departureDate:d.date});
 d.city=away.city;
 j.dayBindings[5].stopId=away.id;
 const a='محطة تجريبية أولى (station-A)',b='محطة تجريبية ثانية (station-B)';
 train(out,d,a,b,'09:15','10:10');
 train(back,d,b,a,'15:30','16:25');
 d.end=995;
 const v=d.visits[0],next={...v,id:'away2',title:'اختبار العودة',start:795,durationMinutes:45};
 Object.assign(v,{start:645,durationMinutes:75});
 d.visits.push(next);
 d.legs=[
  leg(d,1,'start','station-A','09:00','09:10',10),
  leg(d,2,'station-B',v.id,'10:10','10:40',30),
  leg(d,3,v.id,next.id,'12:00','12:15',15),
  leg(d,4,next.id,'station-B','14:40','15:10',30),
  leg(d,5,'station-A','end','16:25','16:35',10)
 ];
 // Only the separate control starts with canonical references.
 if(scenario==='canonical'){
  d.legs[0].toId=out.id+':from';
  d.legs[1].fromId=out.id+':to';
  d.legs[3].toId=back.id+':from';
  d.legs[4].fromId=back.id+':to';
 }
 if(scenario==='wrong-return')back.toPlace.name='محطة تجريبية أولى (station-X)';
 if(scenario==='no-reference')out.fromPlace.name='محطة تجريبية أولى';
 if(scenario==='overlap')train(back,d,b,a,'15:00','15:55');
}
// The original record can use "start" for both the first departure and an
// intermediate return. Feed the raw aliases to the repair host, not hotel IDs.
function checkoutReturn(raw,scenario){
 const day=raw.days[6],group=raw.journey.lodging[0];
 const hotel=group.options.find(o=>o.id===group.chosenOptionId);
 hotel.address='Synthetic checkout address';
 day.startPlace={...day.startPlace,address:scenario==='wrong-checkout-hotel'?'Different synthetic address':hotel.address};
 day.legs[0].fromId='start';
 day.legs[1].toId='start';
 day.legs[2].fromId='start';
 day.legs[2].toId='end';
 if(scenario==='overlap-checkout'){
  day.legs[2].departAt=at(day,'11:10');
  day.legs[2].arriveAt=at(day,'12:10');
 }
}
function makePair(scenario){
 const raw=calibrationTestClaims(item.runId);
 stationDay(raw,scenario);
 const {days,journey}=raw;
 addVisit(days[2]);
 addVisit(days[4]);
 const event=days[3].visits[0];
 Object.assign(event,{kind:'event',durationMinutes:150});
 days[3].legs[1]=leg(days[3],2,event.id,days[3].id+':end','12:30','12:45',15);
 const dep=days[6],hotel=journey.lodging[0].chosenOptionId;
 dep.legs[1].toId=hotel;
 dep.legs.push(leg(dep,3,hotel,dep.id+':end','16:00','17:00',60));
 if(['raw-checkout','wrong-checkout-hotel','overlap-checkout'].includes(scenario))checkoutReturn(raw,scenario);
 const home=days[7];
 home.legs=[{...days[0].legs[0],id:'home-transfer',fromId:home.id+':start',toId:home.id+':end',
  departAt:null,arriveAt:null,durationMinutes:null,duration:{basis:'unknown',citations:[]}}];
 return createCal07RepairFixture({fixture:{raw,input:item.input}});
}

async function expectBlocked(browser,directory,options){
 const host=createCal07RepairServer(options);
 let web,page;
 try{
  web=await openLocalWeb(host,directory);
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
  page.setDefaultTimeout(10000);
  await bindCase(page,web.base,item,'recorded');
  await bindSession(page,web.base,host);
  let writes=0;
  page.on('request',req=>{if(req.method()==='POST')writes++});
  await page.goto(web.base+'/');
  const path=web.base+'/itineraries/jobs/'+item.input.requestId;
  const [reply]=await Promise.all([
   page.waitForResponse(r=>r.url()===path&&r.request().method()==='GET'),
   page.getByRole('button',{name:'استرجع الطلب السابق دون بحث جديد'}).click()
  ]);
  assert.equal((await reply.json()).status,'unavailable');
  await page.getByText(/البرنامج يحتاج إلى مراجعة|لا يتوفر برنامج لهذا الطلب/).first().waitFor();
  assert.equal(await page.getByRole('button',{name:/احفظ|حفظ التعديل|اقترح البرنامج/}).count(),0);
  assert.equal(await page.getByTestId('traveler-program').count(),0);
  assert.equal(writes,0);
  assert.equal(host.generationCalls(),0);
  return {blocked:true,writes,generationCalls:0};
 }finally{
  await page?.close();
  web?.server.close();
  web?.server.closeAllConnections();
  await host.close();
 }
}
function replay(directory,options){
 const {HOME,PATH,CHROME_BIN}=process.env;
 const env={HOME,PATH,CHROME_BIN,RIHLA_CAL07_COPY_DIR:options.directory,
  RIHLA_CAL07_CLAIM_SHA256:options.claimSha256,RIHLA_CAL07_REPORT_SHA256:options.reportSha256};
 const runner=fileURLToPath(new URL('./check-traveler-cases.mjs',import.meta.url));
 const result=JSON.parse(execFileSync(process.execPath,[runner,directory,'--recover-cal07'],{env,encoding:'utf8'}));
 assert.equal(result.revision,3);
 assert.equal(result.throughTable,1);
 assert.ok(result.previewMatched&&result.excursionOrdered&&result.stationLinks);
 assert.ok(result.checkoutUnchanged&&result.eventWithTransfers&&result.unknownDuration);
 assert.equal(result.generationCalls+result.submitted,0);
 return result;
}
async function check(directory,scenario,browser){
 const pair=makePair(scenario);
 try{
  const proof=browser?await expectBlocked(browser,directory,pair.options):replay(directory,pair.options);
  assert.equal(readFileSync(pair.claimPath,'utf8'),pair.claimText);
  assert.equal(readFileSync(pair.reportPath,'utf8'),pair.reportText);
  console.log(JSON.stringify({scenario,...proof,filesUnchanged:true}));
 }finally{pair.cleanup()}
}
const directory=resolve(process.argv[2]);
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{
 for(const scenario of ['wrong-return','no-reference','overlap','wrong-checkout-hotel','overlap-checkout'])await check(directory,scenario,browser);
}finally{await browser.close()}
for(const scenario of ['canonical','raw','raw-checkout'])await check(directory,scenario);
