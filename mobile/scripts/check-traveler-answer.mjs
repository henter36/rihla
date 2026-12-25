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
const evidence=[{claim:'synthetic price example',basis:'published',url:'https://example.test/price',excerpt:'synthetic',observedAt:'2026-12-25'}];
const price={amount:100,currency:'EUR',unit:'room/night',basis:'estimate',observedAt:'2026-12-25',evidence};
const place=name=>({name,address:null,city:'Madrid',country:'Spain',evidence:[]});
const endpoint=(city,zone)=>({city,country:null,zone});
const option=(carrier,departure,arrival)=>({mode:'flight',carrier,serviceNumber:null,departurePlace:null,arrivalPlace:null,
 departure,arrival,durationMinutes:null,connections:[],price:null,bookingUrl:null,note:null,evidence:[]});
const stayOption=(name,recommended,pricePerNight)=>({name,address:null,area:'centre',room:null,pricePerNight,bookingUrl:null,note:null,evidence:[],recommended});
const entry=(kind,title,start,end,overrides={})=>({kind,title,place:null,from:null,to:null,mode:null,start,end,durationMinutes:null,
 description:null,price:null,bookingUrl:null,note:null,evidence:[],...overrides});
function sample(){
 const origin=endpoint('Riyadh','Asia/Riyadh'),madrid=endpoint('Madrid','Europe/Madrid');
 const hotel=place('Hotel A'),museum=place('Museum'),park=place('Park');
 return {question:null,overview:'Full original answer',period:{startDate:'2027-05-04',endDate:'2027-05-08',reason:null},
  origin,returnCity:origin,stops:[{...madrid,arrivalDate:'2027-05-04',departureDate:'2027-05-08'}],
  outbound:{from:origin,to:madrid,recommended:option('Carrier A','2027-05-04T04:00+03:00','2027-05-04T09:00+02:00'),
   alternatives:[option('Carrier B',null,null)],note:null},
  intercity:[],return:{from:madrid,to:origin,recommended:option('Carrier C','2027-05-08T10:00+02:00','2027-05-08T17:00+03:00'),
   alternatives:[option('Carrier D',null,null)],note:null},
  lodging:[{city:'Madrid',checkIn:'2027-05-04',checkOut:'2027-05-08',options:[stayOption('Hotel A',true,price),stayOption('Hotel B',false,null)],note:null}],
  days:[{date:'2027-05-05',city:'Madrid',zone:'Europe/Madrid',overnightCity:'Madrid',startPlace:hotel,endPlace:park,
   schedule:[entry('transport','Walk','09:30','10:00',{from:hotel,to:museum,mode:'walk'}),
    entry('activity','Fixed museum','10:00','11:00',{place:museum,evidence}),
    entry('rest','Rest','11:00','11:30',{place:museum}),
    entry('transport','To park','11:30','12:00',{from:museum,to:park,mode:null}),
    entry('activity','Park visit','12:30','13:00',{place:park})],
   optionalIdeas:[entry('activity','Unconfirmed event',null,null,{place:park,note:'date not known'})],note:null}],
  unresolved:['Flight fares unknown'],notes:['No confirmed booking']};
}
const context={startDate:'2027-05-04',endDate:'2027-05-08',ownedAppointments:[{id:'private-id',title:'Fixed museum',place:'Museum',date:'2027-05-05',zone:'Europe/Madrid',start:600,durationMinutes:60}]};
const previous={model:'synthetic',store:false,instructions:'old',input:JSON.stringify(context),tools:[{type:'web_search'}],max_tool_calls:40,text:{format:{name:'rihla_reference_general_journey_v4'}}};
const wrap=answer=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
async function exercise(browser,loss){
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
  web=await openAnswerReplayWeb(process.argv[2],answerReplay(root,receipt,candidate),loss?['save','edit']:[]);
  page=await browser.newPage({serviceWorkers:'block',viewport:{width:410,height:880}});
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>console.error(e.message.slice(0,150)));
  page.on('request',r=>{if(r.method()==='POST')writes.push(new URL(r.url()).pathname)});
  launches.push(web);
  await enterTravelerWeb(page,web);
 }
 async function check(){
  await page.getByTestId('traveler-program').waitFor();
  const content=await page.getByTestId('traveler-program').innerText();
  for(const text of ['Full original answer','Carrier A','Carrier B','Carrier C','Carrier D','Hotel A','Hotel B','100 EUR','room/night',
   'Fixed museum','10:00','11:00','Rest','To park','Unconfirmed event','Flight fares unknown','No confirmed booking',
   'وسيلة التنقل غير محددة','https://example.test/price'])assert.ok(content.includes(text),text);
 }
 try{
  const start=performance.now();
  await launch();await check();
  const ms=Math.round(performance.now()-start);
  await click('احفظ في رحلاتي');
  await page.getByText('مسودة محفوظة',{exact:true}).waitFor();
  await check();
  assert.deepEqual(web.dropped(),loss?['save']:[]);
  await page.close();await web.close();launches.pop();
  await launch();await click('افتح البرنامج');await check();
  assert.equal(await button('احفظ في رحلاتي').count(),0);
  assert.equal(await page.getByRole('button',{name:/غيّر وقت Fixed museum/}).count(),0);
  await click('غيّر وقت Park visit إلى 12:45');
  await page.getByText(/12:45 — 13:15/).waitFor();
  await check();
  assert.deepEqual(web.dropped(),loss?['edit']:[]);
  await page.close();await web.close();launches.pop();
  await launch();await click('افتح البرنامج');await check();
  await page.getByText(/12:45 — 13:15/).waitFor();
  await page.getByText(/10:00 — 11:00/).waitFor();
  assert.deepEqual(archive.read(receipt).bytes,bytes);
  const actions=writes.filter(p=>p!=='/general/sessions');
  assert.equal(actions.length,2);
  assert.equal(actions[0],'/itineraries/'+receipt.receiptId+'/approve');
  assert.match(actions[1],/^\/trips\/[a-f0-9-]+\/reference-visit-edit\/approve$/);
  console.log({loss,ms,clicks,saves:1,edits:1,dispatches:0,unchanged:true});
 }catch(error){
  console.error(await page?.locator('body').innerText().then(t=>t.slice(0,350)).catch(()=>''));throw error;
 }finally{
  await page?.close();
  for(const host of launches)await host.close();
  rmSync(root,{recursive:true,force:true});
 }
}
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
try{for(const loss of [false,true])await exercise(browser,loss)}finally{await browser.close()}
