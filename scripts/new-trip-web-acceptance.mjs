// «رحلة جديدة» web acceptance (#485): the existing screen, a synthetic three-day trip, a real
// Chromium driven over CDP, and the device fixture. No real provider, no added npm dependency.
// It checks, against the draft the app itself received:
//   1. the schedule is shown exactly in the order and at the times the server returned,
//   2. each activity names its source (or says it has none),
//   3. transfer durations are shown for every leg the route review estimated,
//   4. leaving the screen (another tab) and coming back reopens the same draft without a new
//      search; saving approves once and keeps the reviewed order and times; after a full reload
//      the saved trip is listed again and unchanged on the server. The web
//      build keeps nothing on the device by design, so reopening after closing the page is a
//      phone check (file storage), not a web one.
// Usage: the project does not depend on react-dom/react-native-web, so build the web export from a
// throw-away copy of mobile/ (with contracts/ beside it) that has them installed:
//   cp -r mobile contracts /tmp/rihla-web/ && cd /tmp/rihla-web/mobile && npm ci
//   npx expo install react-dom react-native-web && npx expo export --platform web --output-dir /tmp/rihla-web/out
//   node scripts/new-trip-web-acceptance.mjs --web /tmp/rihla-web/out [--model-first]
// Port 8788 on 127.0.0.1 must be free (the app's default server address).
// --model-first needs a device fixture that reports generationStrategy==='model_first';
// until the server exposes that mode the run stops instead of testing the legacy path.
// --reference-model (#21, #565): the device fixture's synthetic model-planned journey through the
// real server path (jobs, draft envelope, planning save, «رحلاتي», saved model), with the
// documented scenario «مدريد التجريبية», one day, fixture-base. Three visits and four legs.
// --reference-stub (#21, before the server bound the model's plan, #485): the fixture still takes
// the request, and this script answers with the proposed contract envelopes
// (contracts/examples/proposed/reference-journey-envelopes.json): the draft, the planning save
// and the saved trip's model. It checks the screens, not the server.
// --unified-v28 (#598, #622): the isolated unified fixture host with its checked-in operator
// scenario (server/fixtures/unified-v28-device.json). From «البداية»: «مدريد وإشبيلية», from الرياض,
// two adults and a child, no dates, consent → «تواريخ مقترحة» with the reason, a four-day program
// and the group cost → saved once → listed in «رحلاتي» and on «البداية», reopened without a new
// search, and again after a reload. A changed request is refused by the server (403).
// --pilot-review (#598, #628, #630): the same journey on the loopback pilot review host. The model
// call goes through the real pilot runner (rate card, approval, exclusive reservation, usage ledger)
// with an injected transport that returns the operator scenario: never the network. No dispatch
// before consent, one after; the save answer is lost once and saving again neither dispatches
// nor duplicates the trip; reload included.
import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,statSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname,resolve,sep} from 'node:path';
import {createRequire} from 'node:module';
import {createFixtureServer} from '../server/device-fixture.mjs';

const require=createRequire(import.meta.url);
const nt=require('../mobile/ui/new-trip-model.cjs');
const args=process.argv.slice(2);
const webDir=args.includes('--web')?resolve(args[args.indexOf('--web')+1]??''):null;
const modelFirst=args.includes('--model-first');
const referenceStub=args.includes('--reference-stub');
const referenceModel=args.includes('--reference-model');
const pilotReview=args.includes('--pilot-review');
const pilotWeb=args.includes('--pilot-web');
const unifiedV28=args.includes('--unified-v28')||pilotReview||pilotWeb;
const unifiedScenario=unifiedV28?JSON.parse(readFileSync(new URL('../server/fixtures/unified-v28-device.json',import.meta.url),'utf8')):undefined;
const rv=require('../mobile/ui/reference-plan-view.cjs');
const envelopes=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/reference-journey-envelopes.json',import.meta.url),'utf8'));
const referenceExample={plan:envelopes.draft.referencePlan};
const STUB_TRIP=envelopes.saved.trip.id;
const stub={drafts:new Map(),approvals:[]};
const DRAFT_PATH=/^\/itineraries\/([0-9a-f-]{36})$/;
const APPROVE_PATH=/^\/itineraries\/([0-9a-f-]{36})\/approve$/;
const json=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))};
// Lets the fixture answer, then adds the example plan to a draft it returned.
function withReferencePlan(req,res,handler){
 const chunks=[];let head=[200,{}];
 res.writeHead=(status,headers)=>{head=[status,headers??{}];return res};
 res.write=chunk=>{chunks.push(Buffer.from(chunk));return true};
 const end=res.end.bind(res);
 res.end=chunk=>{
  if(chunk)chunks.push(Buffer.from(chunk));
  let body=Buffer.concat(chunks).toString('utf8');
  try{
   const draft=JSON.parse(body);
   // The fixture's legacy draft is replaced by the contract's envelope for the same request.
   if(draft?.status==='itinerary_draft'){const env={...structuredClone(envelopes.draft),requestId:draft.requestId};stub.drafts.set(draft.requestId,env.trip.revision);body=JSON.stringify(env)}
  }catch{/* not JSON: unchanged */}
  const headers=Object.fromEntries(Object.entries(head[1]).filter(([k])=>k.toLowerCase()!=='content-length'));
  for(const [k,v] of Object.entries(res.getHeaders?.()??{}))if(k.toLowerCase()==='content-length')res.removeHeader(k);else headers[k]??=v;
  res.writeHead=http.ServerResponse.prototype.writeHead;
  res.writeHead(head[0],headers);end(body);
 };
 handler(req,res);
}
async function readJson(req){
 const parts=[];
 for await(const p of req){parts.push(p)}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'))}catch{return null}
}
async function referenceRoute(req,res,handler){
 const path=req.url.split('?')[0];
 if(req.method==='GET'&&DRAFT_PATH.test(path)||req.method==='POST'&&path==='/itineraries/generate')return withReferencePlan(req,res,handler);
 if(req.method==='POST'&&APPROVE_PATH.test(path)){
  const body=await readJson(req);
  stub.approvals.push({requestId:APPROVE_PATH.exec(path)[1],body});
  return json(res,200,envelopes.saved);
 }
 if(req.method==='GET'&&path===`/trips/${STUB_TRIP}/model`)return json(res,200,envelopes.model);
 if(path.startsWith(`/trips/${STUB_TRIP}/`))return json(res,404,{code:'NOT_FOUND'});
 return handler(req,res);
}
if(!webDir||!existsSync(join(webDir,'index.html')))throw new Error('Pass --web DIR with an Expo web export (see the header).');
const chrome=process.env.RIHLA_BROWSER||['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>existsSync(p));
if(!chrome)throw new Error('Chrome/Chromium is required');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let diagnose=async()=>'';
async function until(fn,label,timeout=30000){
 const end=Date.now()+timeout;
 const tick=async()=>{
  if(await fn())return;
  if(Date.now()>=end)throw new Error('Acceptance timed out: '+label+'\nScreen: '+(await diagnose().catch(()=>'')));
  await sleep(150);
  return tick();
 };
 return tick();
}

// The pilot review host as the operator runs it with --review (#630): createFlexiblePilotReviewFixture,
// synthetic settings only, a disposable directory and ledger, and a counted injected transport.
async function pilotReviewHost(){
 const {createFlexiblePilotReviewFixture}=await import('../server/flexible-pilot-review-fixture.mjs');
 const host=createFlexiblePilotReviewFixture();
 const fixture={server:host.server,token:host.token,generationStrategy:host.generationStrategy,cleanup:()=>{host.server.close();host.cleanup()}};
 return {fixture,calls:host.calls};
}

// --pilot-web (#633): the operator's own entry, `research-flexible-pilot-web.mjs --review --web
// EXPORT`, serves this export and the review host on 127.0.0.1:8788 by itself. This script only
// drives the browser; the token is read from the operator's console line, as the owner would.
async function operatorPilotWeb(){
 const proc=spawn(process.execPath,[new URL('./research-flexible-pilot-web.mjs',import.meta.url).pathname,'--review','--web',webDir],{stdio:['ignore','pipe','pipe']});
 let out='';
 const line=await new Promise((ok,ko)=>{
  const t=setTimeout(()=>ko(new Error('PILOT_WEB_START_TIMEOUT')),30000);
  proc.stdout.on('data',d=>{out+=d;const i=out.indexOf('\n');if(i>=0){clearTimeout(t);ok(out.slice(0,i))}});
  proc.on('exit',code=>{clearTimeout(t);ko(new Error('PILOT_WEB_EXITED '+code))});
 });
 const started=JSON.parse(line);
 assert.equal(started.base,'http://127.0.0.1:8788','the app\'s default address');
 assert.equal(started.mode,'injected_test');
 assert.equal(started.networkExecuted,false);
 return {token:started.token,generationStrategy:'unified_fixture',cleanup:()=>proc.kill('SIGTERM')};
}

// The app's default server is http://127.0.0.1:8788 (App.js); serve the build and proxy the
// fixture API on that one origin so the app needs no address change.
const strategy=(modelFirst&&'model_first')||(referenceModel&&'reference_model')||(unifiedV28&&'unified_fixture')||null;
const pilot=pilotReview?await pilotReviewHost():null;
const fixture=pilotWeb?await operatorPilotWeb():pilot?.fixture??createFixtureServer({host:'127.0.0.1',...(strategy?{generationStrategy:strategy}:{}),...(unifiedV28?{unifiedScenario}:{})});
if(referenceModel&&fixture.generationStrategy!=='reference_model')throw new Error('REFERENCE_MODEL_FIXTURE_UNAVAILABLE');
if(modelFirst&&fixture.generationStrategy!=='model_first'){
 fixture.cleanup?.();
 throw new Error('MODEL_FIRST_FIXTURE_UNAVAILABLE: the device fixture does not report generationStrategy model_first yet.');
}
const TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.ttf':'font/ttf','.ico':'image/x-icon'};
// Static files: a fixed list made once from the export, looked up by exact path. No file path is
// built from a request, and anything not in the list goes to the fixture's own handler in this
// process (no forwarded request).
const files=new Map(readdirSync(webDir,{recursive:true}).map(String).filter(rel=>statSync(join(webDir,rel)).isFile())
 .map(rel=>['/'+rel.split(sep).join('/'),join(webDir,rel)]));
files.set('/',join(webDir,'index.html'));
const api=pilotWeb?null:fixture.server.listeners('request')[0];
const front=pilotWeb?null:http.createServer((req,res)=>{
 const file=req.method==='GET'?files.get(req.url.split('?')[0]):undefined;
 if(file===undefined)return referenceStub?void referenceRoute(req,res,api):api(req,res);
 res.writeHead(200,{'Content-Type':TYPES[extname(file)]??'application/octet-stream'});
 res.end(readFileSync(file));
});
const profile=mkdtempSync(join(tmpdir(),'rihla-newtrip-'));
let child,ws;
const grouped=process.platform!=='win32';
function signalBrowser(signal){
 if(!child?.pid)return;
 try{if(grouped)process.kill(-child.pid,signal);else if(child.exitCode===null)child.kill(signal)}catch(e){if(e.code!=='ESRCH')throw e}
}

try{
 if(front){front.listen(8788,'127.0.0.1');await once(front,'listening')}
 const base='http://127.0.0.1:8788';
 child=spawn(chrome,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--window-size=390,844','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe'],detached:grouped});
 let exited=false;child.on('exit',()=>{exited=true});
 const portFile=join(profile,'DevToolsActivePort');
 await until(()=>{
  if(exited)throw new Error('Browser failed to start');
  return existsSync(portFile);
 },'Chrome startup',45000);
 const port=readFileSync(portFile,'utf8').split('\n')[0];
 const target=(await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,ko)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',ko,{once:true})});
 let seq=0;const pending=new Map(),errors=[],requests=new Map(),bodies=[];
 const cdp=(method,params={})=>new Promise((ok,ko)=>{
  const id=++seq,timer=setTimeout(()=>{pending.delete(id);ko(new Error('CDP timeout: '+method))},20000);
  pending.set(id,{ok,ko,timer});ws.send(JSON.stringify({id,method,params}));
 });
 ws.addEventListener('message',event=>{
  const m=JSON.parse(event.data);
  if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);m.error?p.ko(new Error(m.error.message)):p.ok(m.result)}}
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description??m.params.exceptionDetails.text);
  if(m.method==='Network.requestWillBeSent'&&(m.params.request.url.startsWith(base+'/itineraries')||m.params.request.url.startsWith(base+'/unified-trip-fixture/'))&&m.params.request.method!=='OPTIONS')requests.set(m.params.requestId,{method:m.params.request.method,path:m.params.request.url.slice(base.length)});
  if(m.method==='Network.loadingFinished'&&requests.has(m.params.requestId)){
   const r=requests.get(m.params.requestId);
   cdp('Network.getResponseBody',{requestId:m.params.requestId}).then(b=>{try{bodies.push({...r,json:JSON.parse(b.body)})}catch{/* not JSON */}}).catch(()=>{});
  }
 });
 await cdp('Page.enable');await cdp('Runtime.enable');await cdp('Network.enable');
 const evaluate=async expression=>{
  const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails)throw new Error('DOM evaluation failed: '+r.exceptionDetails.text);
  return r.result.value;
 };
 const q=JSON.stringify;
 // Accessible name = aria-label, else visible text. Only rendered elements count.
 const FIND=`(role,name,exact)=>[...document.querySelectorAll('[role="'+role+'"]')].filter(e=>e.getClientRects().length).find(e=>{const t=(e.getAttribute('aria-label')||e.textContent||'').trim();return exact?t===name:t.includes(name)})`;
 const exists=(role,name,exact=true)=>evaluate(`!!(${FIND})(${q(role)},${q(name)},${exact})`);
 async function pressAt(expr,label){
  const box=await evaluate(`(()=>{const e=${expr};if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if(!box)throw new Error('Not found: '+label);
  const mouse=type=>cdp('Input.dispatchMouseEvent',{type,x:box.x,y:box.y,button:'left',clickCount:1});
  await mouse('mouseMoved');
  await mouse('mousePressed');
  await mouse('mouseReleased');
  await sleep(250);
 }
 const press=(role,name,exact=true)=>pressAt(`(${FIND})(${q(role)},${q(name)},${exact})`,role+' '+name);
 async function type(label,text){
  await pressAt(`document.querySelector('input[aria-label=${q(label)}],textarea[aria-label=${q(label)}],input[placeholder=${q(label)}]')`,'field '+label);
  await cdp('Input.insertText',{text});await sleep(150);
 }
 // Direction marks (bidi isolates around time ranges) are layout, not text.
 const lines=async()=>(await evaluate('document.body.innerText')).replace(/[\u200e\u200f\u2066-\u2069]/g,'').split('\n').map(s=>s.trim()).filter(Boolean);
 diagnose=async()=>(await lines()).slice(0,40).join(' | ');
 const draftsReceived=()=>bodies.filter(b=>b.method!=='POST'||b.path==='/itineraries/generate').map(b=>b.json).filter(j=>j?.status==='itinerary_draft'&&j.model);
 const generateCalls=()=>[...requests.values()].filter(r=>r.method==='POST'&&/^\/itineraries\/(generate|jobs)$/.test(r.path)).length;

 // «ابدأ من أي شيء» (#583): «لديّ وجهة» → destination → two dates → consent → «أعدّ رحلتي». The dated
 // request continues in the existing form with the destination, dates and travelers already filled.
 // fromHome: the destination was typed on «البداية» (v28) and arrives already filled in.
 async function startDated(dest,{fromHome=false}={}){
  if(fromHome){
   await until(async()=>(await evaluate(`document.querySelector('input[aria-label="إلى أين؟"]')?.value`))===dest,'the destination typed on «البداية» is carried into the request');
  }else{
   await until(()=>exists('button','لديّ وجهة',false),'trip start');
   await shot('start-hub');
   await press('button','لديّ وجهة',false);
   await type('إلى أين؟',dest);
  }
  // Without consent nothing is sent; without dates the approved flexible plan is shown, and nothing is sent either.
  const before=requests.size;
  await press('button','أعدّ رحلتي');
  await until(async()=>(await lines()).some(l=>l.startsWith('الموافقة مطلوبة')),'consent asked before sending');
  await press('checkbox','أوافق على إرسال',false);
  await shot('start-request');
  await press('button','أعدّ رحلتي');
  await until(()=>exists('button','حدّد التاريخين'),'the flexible plan');
  // The flexible plan goes through its test transport (#615) once, after consent. This fixture
  // server has not registered it: the screen says so, and nothing is saved or retried.
  await until(async()=>(await lines()).some(l=>l.includes('غير متاح على هذا الخادم بعد')),'the flexible transport is absent here, said in words');
  await shot('start-flexible');
  const flexibleCalls=[...requests.values()].filter(r=>r.method==='POST'&&r.path.startsWith('/unified-trip-fixture/'));
  assert.deepEqual(flexibleCalls.map(r=>`${r.method} ${r.path}`),['POST /unified-trip-fixture/requests'],'one flexible request, after consent');
  assert.equal(requests.size,before+1,'nothing without consent, nothing else for a flexible plan');
  await press('button','حدّد التاريخين');await sleep(200);
  const day=await evaluate(`[...document.querySelectorAll('[role="button"][aria-label]')].filter(e=>e.getClientRects().length&&/^\\d{4}-\\d{2}-\\d{2}$/.test(e.getAttribute('aria-label'))&&e.getAttribute('aria-disabled')!=='true').map(e=>e.getAttribute('aria-label'))[0]`);
  assert.ok(day,'a selectable day');
  await pressAt(`[...document.querySelectorAll('[aria-label=${q(day)}]')].filter(e=>e.getClientRects().length)[0]`,'departure '+day);
  await pressAt(`[...document.querySelectorAll('[aria-label=${q(day)}]')].filter(e=>e.getClientRects().length).pop()`,'return '+day);
  await press('checkbox','أوافق على إرسال',false);
  await press('button','أعدّ رحلتي');
  await until(()=>exists('button','اقترح البرنامج'),'the dated request continues in the form');
  const kept=await evaluate(`document.querySelector('input[aria-label="إلى أين؟"]')?.value`);
  assert.equal(kept,dest,'the destination is carried over, not asked again');
 }
 // The app opens on «البداية» (owner, 14 Dec: v28) unless a trip is under way; home=false goes on to «رحلاتي».
 async function connect({home=false}={}){
  await cdp('Page.navigate',{url:base+'/'});
  await until(()=>exists('button','متابعة'),'consent screen');
  await press('button','متابعة');
  await type('رمز الاختبار المؤقت',fixture.token);
  await press('button','اتصل بالخادم');
  await until(()=>exists('button','افتح الواجهة الجديدة على هذا الخادم'),'connected');
  await press('button','افتح الواجهة الجديدة على هذا الخادم');
  await until(async()=>(await lines()).includes('وين ودّك تروح؟'),'«البداية» is the landing destination');
  if(!home)await press('tab','رحلاتي',false);
 }
 // The draft as the screen shows it: per day, time · title · place? · length · source, in order.
 const shownParts=item=>[item.time,item.title+(item.fixed?' · ثابت':''),item.place,item.length,item.source].filter(Boolean);
 async function assertDraftShown(draft,label){
  const view=nt.draftView(draft,Date.now()),shown=await lines();
  for(const [i,day] of view.days.entries()){
   const from=shown.indexOf(day.title),next=view.days[i+1]?shown.indexOf(view.days[i+1].title):shown.length;
   assert.ok(from>=0&&next>from,label+': day header shown in order: '+day.title);
   const block=shown.slice(from+1,next);
   assert.equal(block.filter(l=>/^\d\d:\d\d$/.test(l)).length,day.items.length,label+': no extra or missing visits on '+day.title);
   let at=0;
   for(const want of day.items.flatMap(item=>shownParts(item))){
    const k=block.indexOf(want,at);
    assert.ok(k>=at,`${label}: «${want}» shown in its place on ${day.title}`);
    at=k+1;
   }
  }
  return view;
 }

 // The model's plan (#21): shown in its order with legs and sources, saved once with the
 // proposed planning body after the acknowledgement, then opened as the saved trip.
 async function referenceChecks(){
  const view=rv.planView(referenceExample.plan);
  await until(()=>exists('button',rv.SAVE.cta),'model plan shown',90000);
  assert.equal(await exists('button','جهّز الأماكن والانتقالات'),false,'no place picking or route review on this path');
  const expectInOrder=async(label)=>{
   const shown=await lines();let at=0;
   for(const d of view.days){
    for(const want of [`${d.label} · ${d.city}`,...d.items.flatMap(i=>i.type==='visit'?[i.time,...(i.fixed?['موعدك الثابت']:[]),i.title,...(i.source?[`المصدر: ${i.source.label}`]:[])]:[i.text])]){
     const k=shown.indexOf(want,at);
     assert.ok(k>=at,`${label}: «${want}» shown in the model's order`);
     at=k+1;
    }
   }
   return shown;
  };
  const shown=await expectInOrder('draft');
  // RIHLA_SHOT=<file.png>: a full-page picture of the plan step, for a visual check.
  if(process.env.RIHLA_SHOT){
   // The app scrolls inside its own view: a tall viewport shows the whole step at once.
   await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:2600,deviceScaleFactor:1,mobile:true});await sleep(600);
   const shot=await cdp('Page.captureScreenshot',{format:'png'});
   writeFileSync(process.env.RIHLA_SHOT,Buffer.from(shot.data,'base64'));
   await cdp('Emulation.clearDeviceMetricsOverride');await sleep(300);
  }
  assert.ok(shown.includes('خيارات مبدئية'),'unconfirmed events stay outside the schedule');
  const draft=[...stub.drafts.entries()].at(-1);
  assert.ok(draft,'the draft the app received');
  await press('button',rv.SAVE.cta);await sleep(500);
  assert.equal(stub.approvals.length,0,'no approval before the acknowledgement');
  await press('checkbox',rv.SAVE.consent.slice(0,20),false);
  await press('button',rv.SAVE.cta);
  await until(()=>stub.approvals.length>0,'approval sent');
  await sleep(500);
  assert.equal(stub.approvals.length,1,'one approval request');
  assert.deepEqual(stub.approvals[0],{requestId:draft[0],body:rv.saveBody(draft[1])},'the proposed planning body, at the draft revision');
  await savedDayChecks(view,'saved trip');
  assert.equal(generateCalls()>=1&&generateCalls()<=2,true,'one search');
  assert.deepEqual(errors,[]);
  console.log(`PASS reference_stub — ${view.days.length} days, ${view.days.reduce((n,d)=>n+d.items.filter(i=>i.type==='visit').length,0)} visits and ${view.days.reduce((n,d)=>n+d.items.filter(i=>i.type==='leg').length,0)} legs in the model's order, saved once with the planning body, opened as day cards (tabs per day) with the activity page`);
 }


 // The saved model trip (owner, 11 Dec): the app's day screen, one tab per day, the model's
 // visits as cards in its order; a card opens the activity page and comes back.
 // RIHLA_SHOT_SAVED=<prefix>: pictures of the day screen and the activity page, for a visual check.
 async function shot(name){
  if(!process.env.RIHLA_SHOT_SAVED)return;
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:1700,deviceScaleFactor:1,mobile:true});await sleep(600);
  const img=await cdp('Page.captureScreenshot',{format:'png'});
  writeFileSync(`${process.env.RIHLA_SHOT_SAVED}-${name}.png`,Buffer.from(img.data,'base64'));
  await cdp('Emulation.clearDeviceMetricsOverride');await sleep(300);
 }
 async function savedDayChecks(view,label){
  await until(()=>exists('button','رجوع إلى رحلاتي'),label+': day screen');
  for(const [i,d] of view.days.entries()){
   if(view.days.length>1)await press('tab',`اليوم ${i+1}`,false);
   await sleep(300);
   const shown=await lines();let at=0;
   for(const v of d.items.filter(x=>x.type==='visit')){
    const k=shown.indexOf(v.title,at);
    assert.ok(k>=at,`${label}: «${v.title}» on day ${i+1} in the model's order`);
    at=k+1;
   }
  }
  if(view.days.length>1)await press('tab','اليوم 1',false);
  await shot('day');
  {
   // #572: every «HH:MM – HH:MM» reads left to right: the start sits left of the end.
   const pos=await evaluate(`(()=>{const out=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){const t=n.textContent;const m=t.match(/(\\d{2}:\\d{2}) – (\\d{2}:\\d{2})/);if(!m)continue;const r=document.createRange();const i=t.indexOf(m[1]);r.setStart(n,i);r.setEnd(n,i+5);const a=r.getBoundingClientRect().x;const j=t.indexOf(m[2],i+5);r.setStart(n,j);r.setEnd(n,j+5);const b=r.getBoundingClientRect().x;out.push({text:m[0],start:a,end:b})}return out})()`);
   assert.ok(pos.length>0,label+': time ranges on the day screen');
   for(const p of pos)assert.ok(p.start<p.end,`${label}: «${p.text}» reads left to right`);
  }
  const first=view.days[0].items.find(x=>x.type==='visit');
  await press('button',first.title,false);
  await until(async()=>(await lines()).includes('عن النشاط'),label+': activity page');
  const page=await lines();
  assert.ok(page.includes(first.title),label+': the activity page names the visit');
  assert.ok(page.includes('المصادر'),label+': the activity page lists its sources');
  await shot('activity');
  await press('button','رجوع إلى البرنامج');
  await until(()=>exists('button','رجوع إلى رحلاتي'),label+': back on the day screen');
 }
 // The real model-planned journey (#565): the phone's own form, the server's envelopes.
 async function referenceModelRun(){
  const sent=()=>bodies.filter(b=>b.method==='POST'&&/\/approve$/.test(b.path));
  await connect();
  // An empty «رحلاتي» offers «لديّ وجهة»; a list offers «+ رحلة جديدة».
  await until(async()=>await exists('button','+ رحلة جديدة')||await exists('button','لديّ وجهة',false),'trips list');
  if(await exists('button','+ رحلة جديدة'))await press('button','+ رحلة جديدة');else await press('button','لديّ وجهة',false);
  await startDated('مدريد التجريبية');
  await type('أين ستقيم؟','fixture-base');
  await press('radio','1');
  await press('button','تفاصيل إضافية (اختياري)',false);await sleep(200);await press('checkbox','فن');
  await press('checkbox','أوافق',false);
  await press('button','اقترح البرنامج');
  await until(()=>exists('button',rv.SAVE.cta),'model plan shown',90000);
  const draft=bodies.findLast(b=>b.method==='GET'&&/^\/itineraries\/[0-9a-f-]{36}$/.test(b.path))?.json;
  assert.ok(draft?.referencePlan,'the server returned the draft envelope');
  assert.equal(Object.hasOwn(draft,'model'),false,'no legacy model in the envelope');
  const view=rv.planView(draft.referencePlan);
  const visits=view.days.flatMap(d=>d.items.filter(i=>i.type==='visit')),legs=view.days.flatMap(d=>d.items.filter(i=>i.type==='leg'));
  assert.deepEqual([visits.length,legs.length],[3,4],'three visits and four legs');
  const shown=await lines();let at=0;
  for(const i of view.days[0].items){
   const want=i.type==='visit'?i.title:i.text;
   const k=shown.indexOf(want,at);
   assert.ok(k>=at,`«${want}» shown in the model's order`);
   at=k+1;
  }
  assert.equal(await exists('button','جهّز الأماكن والانتقالات'),false);
  await press('button',rv.SAVE.cta);await sleep(500);
  assert.equal(sent().length,0,'no approval before the acknowledgement');
  await press('checkbox',rv.SAVE.consent.slice(0,20),false);
  await press('button',rv.SAVE.cta);
  await until(()=>sent().length>0,'approval answered',60000);
  const saved=sent()[0].json;
  assert.equal(saved?.status,'itinerary_saved');
  assert.equal(saved.bookingExecuted,false);
  await savedDayChecks(view,'saved trip');
  // Full reload: the trip is listed from the server and opens with the same plan.
  await cdp('Page.navigate',{url:'about:blank'});await sleep(300);
  await connect();
  await until(async()=>(await lines()).includes('مدريد التجريبية'),'saved trip listed after reload');
  await press('button','افتح البرنامج',false);
  await savedDayChecks(view,'after reload');
  assert.equal(sent().length,1,'one approval request');
  assert.deepEqual(errors,[]);
  console.log(`PASS reference_model — ${visits.length} visits and ${legs.length} legs in the model's order from the server, saved once (no booking), listed in «رحلاتي», reopened after reload as day cards with the activity page`);
 }

 async function unifiedRun(){
  const flexCalls=()=>[...requests.values()].filter(r=>r.path.startsWith('/unified-trip-fixture/'));
  const posts=path=>flexCalls().filter(r=>r.method==='POST'&&r.path===path).length;
  const until28=()=>until(async()=>(await lines()).includes('22 – 25 ديسمبر'),'the suggested dates',60000);
  await connect({home:true});
  await type('إلى أين؟','مدريد وإشبيلية');
  await press('button','ابدأ');
  await until(async()=>(await evaluate(`document.querySelector('input[aria-label="إلى أين؟"]')?.value`))==='مدريد وإشبيلية','the destination carried into the request');
  await type('الانطلاق من','الرياض');
  await press('button','زيادة البالغون');
  await press('button','زيادة الأطفال');
  if(pilot){
   await press('button','أعدّ رحلتي');
   await until(async()=>(await lines()).some(l=>l.includes('الموافقة')),'consent asked first');
   assert.equal(pilot.calls(),0,'no dispatch before consent');
  }
  await press('checkbox','أوافق على إرسال',false);
  await press('button','أعدّ رحلتي');
  await until28();
  const shown=await lines();
  for(const t of ['تواريخ مقترحة','لا تصبح تاريخي رحلتك حتى تحددهما أنت.','البرنامج على التواريخ المقترحة','احفظ في رحلاتي'])assert.ok(shown.includes(t),t);
  // #633: the result says what produced it; test data is never presented as a search.
  assert.ok(shown.includes('نتيجة اختبار اصطناعية، وليست بحثًا حقيقيًا. لا تستخدمها للسفر.'),'the synthetic result is labelled');
  assert.ok(shown.some(l=>l.includes('للمجموعة')),'the group cost');
  assert.equal(posts('/unified-trip-fixture/requests'),1,'one request after consent');
  await shot('v28-plan');
  // #320/#485: the traveler leaves before saving and comes back; the same request is read back
  // from the server, not searched again. (Kept across an app restart on the device; the web
  // preview keeps it in memory only, so a page reload is not this test: native-render-check covers it.)
  await press('tab','البداية',false);
  await until(async()=>(await lines()).includes('وين ودّك تروح؟'),'left for «البداية»');
  await press('tab','رحلاتي',false);
  await until28();
  assert.equal(posts('/unified-trip-fixture/requests'),1,'reopening does not search again');
  assert.equal(posts('/unified-trip-fixture/recover'),1,'the same request read back once');
  if(pilot){
   assert.equal(pilot.calls(),1,'one dispatch after consent');
   // The server saves, then the answer is lost on the way back (#626): the screen says it does
   // not know, and saving again returns the same trip without another dispatch.
   let dropped=false;
   const drop=event=>{const m=JSON.parse(event.data);if(m.method==='Fetch.requestPaused'){
    if(dropped)void cdp('Fetch.continueResponse',{requestId:m.params.requestId});
    else{dropped=true;void cdp('Fetch.failRequest',{requestId:m.params.requestId,errorReason:'ConnectionReset'})}}};
   ws.addEventListener('message',drop);
   await cdp('Fetch.enable',{patterns:[{urlPattern:'*/unified-trip-fixture/save',requestStage:'Response'}]});
   await press('button','احفظ في رحلاتي');
   await until(async()=>(await lines()).some(l=>l.includes('لا نعرف إن حُفظت الخطة')),'a lost save answer, said in words',30000);
   assert.ok(dropped);
   await cdp('Fetch.disable');ws.removeEventListener('message',drop);
   const held=await (await fetch(`${base}/unified-trip-fixture/trips`,{headers:{Authorization:'Bearer '+fixture.token}})).json();
   assert.equal(held.trips.length,1,'the server saved before the answer was lost');
  }
  await press('button','احفظ في رحلاتي');
  await until(async()=>(await lines()).some(l=>l.includes('حُفظت الخطة المرنة')),'saved, said in words',30000);
  assert.equal(posts('/unified-trip-fixture/save'),pilot?2:1,'saved once (again once after a lost answer)');
  if(pilot){
   const held=await (await fetch(`${base}/unified-trip-fixture/trips`,{headers:{Authorization:'Bearer '+fixture.token}})).json();
   assert.equal(held.trips.length,1,'saving again does not duplicate the trip');
   assert.equal(pilot.calls(),1,'saving again does not dispatch');
  }
  await until(async()=>(await lines()).includes('خطط مرنة'),'listed apart from dated trips in «رحلاتي»');
  assert.ok((await lines()).includes('تواريخ مقترحة · 22 – 25 ديسمبر'),'listed with its suggested dates');
  await press('button','افتح الخطة');
  await until28();
  assert.ok((await lines()).includes('البرنامج على التواريخ المقترحة'),'reopened with its program');
  await shot('v28-saved');
  // A reload: the saved plan leads «البداية», read back without a new search.
  await cdp('Page.navigate',{url:'about:blank'});await sleep(300);
  await connect({home:true});
  await until(async()=>(await lines()).includes('مدريد وإشبيلية'),'the saved plan on «البداية» after reload');
  await press('button','افتح الخطة');
  await until28();
  assert.equal(posts('/unified-trip-fixture/requests'),1,'no new search on reopening');
  assert.equal(posts('/unified-trip-fixture/recover'),1,'only coming back before saving read the request back');
  // The server holds the operator's request: any other request is refused, nothing is saved.
  const other={...unifiedScenario.request,requestId:'00000000-0000-4000-8000-0000000000aa',context:{...unifiedScenario.request.context,destination:{value:'غرناطة',source:'typed'}}};
  const refused=await fetch(`${base}/unified-trip-fixture/requests`,{method:'POST',headers:{Authorization:'Bearer '+fixture.token,'Content-Type':'application/json'},body:JSON.stringify(other)});
  assert.equal(refused.status,403);
  assert.deepEqual(errors,[]);
  if(pilotWeb){
   console.log('PASS pilot_web — the operator entry (--review --web) served this export and the review host on 127.0.0.1:8788: labelled synthetic result, «تواريخ مقترحة» with its program and group cost, read back after leaving unsaved, saved once, listed, reopened after reload; one request from the browser; another request refused (403)');
   return;
  }
  if(pilot){
   assert.equal(pilot.calls(),1,'one pilot dispatch for the whole run, reload included');
   console.log('PASS pilot_review — createFlexiblePilotReviewFixture (#630): no dispatch before consent, one after through the pilot runner (injected transport, no network); read back after leaving unsaved; «تواريخ مقترحة» with its program and group cost; the save answer lost once, saved again as the same trip without another dispatch; listed, reopened after reload; another request refused (403)');
   return;
  }
  console.log('PASS unified_v28 — «تواريخ مقترحة» 22 – 25 ديسمبر with the reason, a four-day program and the group cost from the isolated host; read back after leaving unsaved (#320), saved once, listed in «رحلاتي» and on «البداية», reopened and after reload without a new search; another request refused (403)');
 }

 // 1. A synthetic three-day request through the existing screen.
 if(unifiedV28){await unifiedRun()}
 else if(referenceModel){await referenceModelRun()}
 else{
 await connect({home:true});
 await shot('home');
 await type('إلى أين؟','مدريد');
 await press('button','ابدأ');
 await startDated('مدريد',{fromHome:true});
 await type('أين ستقيم؟','فندق اصطناعي');
 await press('radio','3');
 await press('button','تفاصيل إضافية (اختياري)',false);await sleep(200);await press('checkbox','فن');
 await press('checkbox','أوافق',false);
 await press('button','اقترح البرنامج');
 if(referenceStub)await referenceChecks();
 else{
 await until(()=>exists('button','جهّز الأماكن والانتقالات'),'draft shown',90000);
 await until(()=>draftsReceived().length>0,'draft body captured');
 const draft=draftsReceived().at(-1),requestId=draft.requestId;
 const view=await assertDraftShown(draft,'first draft');
 assert.equal(view.days.length,3);
 // The app may try the job queue first and fall back to direct generation: one search, one or
 // two requests. What must not happen is any further request after the draft exists.
 const searches=generateCalls();
 assert.ok(searches>=1&&searches<=2);

 // 2. Leave the screen through the tab bar and come back: the same draft is reopened from the
 //    server (read back, no new search).
 await press('tab','الآن',false);
 await until(async()=>!(await exists('button','جهّز الأماكن والانتقالات')),'left the draft');
 await press('tab','رحلاتي',false);
 await until(()=>exists('button','جهّز الأماكن والانتقالات'),'draft reopened on return');
 await assertDraftShown(draft,'resumed draft');
 assert.equal(generateCalls(),searches,'resuming does not search again');

 // 3. Places and transfers: every estimated leg shows its duration and arrival.
 await press('button','جهّز الأماكن والانتقالات');
 // Confirm each proposed place until the review is reached (synthetic places carry «(اصطناعي)»).
 const confirmPlaces=async round=>{
  if(round>=20||await exists('button','احفظ الرحلة'))return;
  if(await exists('button','لكل محطات',false))await press('button','لكل محطات',false);
  else if(await exists('button','(اصطناعي)',false))await press('button','(اصطناعي)',false);
  else{
   const next=['راجع الانتقالات والأماكن','راجع الانتقالات','تابع'];
   const found=(await Promise.all(next.map(name=>exists('button',name)))).indexOf(true);
   if(found>=0)await press('button',next[found]);
   await sleep(500);
  }
  return confirmPlaces(round+1);
 };
 await confirmPlaces(0);

 await until(()=>exists('button','احفظ الرحلة'),'route review shown',60000);
 const review=bodies.findLast(b=>b.method==='POST'&&b.path===`/itineraries/${requestId}/route-review`)?.json;
 assert.ok(review,'route review body captured');
 const legs=JSON.stringify(review).match(/"durationMinutes":\d+/g)?.length??0;
 // One line per leg: «<mode> <N> د · تصل HH:MM …» (edit-model). Plain string checks, no regex.
 const shownLegs=(await lines()).filter(l=>l.includes(' د · تصل ')&&l.includes(' بهامش ')).length;
 assert.ok(legs>0,'the route review estimated legs');
 assert.equal(shownLegs,legs,'one line with duration and arrival per estimated leg');

 // 4. Save: one approval, and the saved trip keeps the reviewed visits in the same order and times.
 // Saving needs the explicit acknowledgement first; without it nothing is sent.
 await press('button','احفظ الرحلة');await sleep(500);
 assert.equal([...requests.values()].some(r=>r.path===`/itineraries/${requestId}/approve`),false,'no approval before the acknowledgement');
 await press('checkbox','أفهم أن الأنشطة مرشحات غير مؤكدة التوفر',false);
 await press('button','احفظ الرحلة');
 await until(()=>bodies.some(b=>b.method==='POST'&&b.path===`/itineraries/${requestId}/approve`),'approval answered',60000);
 const approved=bodies.findLast(b=>b.method==='POST'&&b.path===`/itineraries/${requestId}/approve`).json;
 assert.ok(approved?.trip?.id,'the approval returned the saved trip');
 const visits=t=>t.days.map(d=>(d.activities??[]).map(a=>[a.title,a.start]));
 assert.deepEqual(visits(approved.trip),draft.trip.days.map(d=>(d.activities??[]).map(a=>[a.title,a.start])),'saved in the reviewed order and times');
 assert.equal([...requests.values()].filter(r=>r.method==='POST'&&r.path===`/itineraries/${requestId}/approve`).length,1,'one approval request');

 // 5. Full reload: the web build keeps nothing on the device by design; the saved trip is on the
 //    server and listed again, unchanged, with no new search.
 await cdp('Page.navigate',{url:'about:blank'});await sleep(300);
 await connect();
 await until(async()=>(await lines()).includes(approved.trip.title??'مدريد'),'saved trip listed after reload');
 const stored=await (await fetch(`${base}/trips/${encodeURIComponent(approved.trip.id)}`,{headers:{Authorization:'Bearer '+fixture.token}})).json();
 assert.deepEqual(visits(stored.trip??stored),visits(approved.trip),'server copy keeps the same order and times');
 assert.equal(generateCalls(),searches,'reload does not search again');
 assert.deepEqual(errors,[]);
 console.log(`PASS: «رحلة جديدة» web, ${modelFirst?'model_first':'legacy'} fixture — 3 days, ${view.days.reduce((n,d)=>n+d.items.length,0)} visits in server order with sources, ${shownLegs} transfer lines, resume without a new search, saved once, listed and intact after reload`);
 }
 }
}finally{
 try{ws?.close()}catch{/* closing */}
 signalBrowser('SIGTERM');await sleep(400);signalBrowser('SIGKILL');
 front?.close();front?.closeAllConnections?.();
 fixture.cleanup?.();
 rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
}
