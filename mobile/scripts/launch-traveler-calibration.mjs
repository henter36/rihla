// --recover-cal04 <rehearsal export> MAD-SEV-CAL-04-20270122 opens
// or --recover-cal05 <rehearsal export> CPT-CAL-05-20270215 opens
// or --recover-cal06 <rehearsal export> PAR-CAL-06-20270202 opens
// or --recover-cal07 <rehearsal export> TYO-CAL-07-20270318 opens
// or --recover-cal08 <rehearsal export> IST-CAL-08-20270205 opens
// only the matching verified private copy. The recorded host has no dispatch path.
// Cases 04–08: append the full run ID after the export path. --simulate
// and --simulate-loss use only the injected host. --live requires the
// independently prepared matching operator environment. Never prepare here.
// Local operator only. Use a trusted Expo web export of traveler-live-rehearsal
// (--simulate, --simulate-copy, --simulate-copy-loss) or traveler-live-calibration
// (--live). No option clicks submit. Copy modes require RIHLA_CAL03_COPY_SHA256
// from the independent audit and a private pair in ~/.rihla-cal03-web-copy.
// node mobile/scripts/launch-traveler-calibration.mjs --simulate /absolute/export
// Install playwright-core locally and set CHROME_BIN to a trusted Chrome executable.
import {createServer,request} from 'node:http';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';

export async function openLocalWeb(host,directory,intercept,ephemeral=false){
 const backend=await host.listen();
 const server=createServer((req,res)=>{
  const url=new URL(req.url,backend);
  if(url.origin!==backend){res.writeHead(403);res.end();return}
  intercept?.onRequest?.(req,url);
  const upstream=request(url,{method:req.method,headers:req.headers},reply=>{
   if(intercept?.(req,res,url,reply)){reply.resume();return}
   const headers={...reply.headers,connection:'close'};
   delete headers['keep-alive'];
   res.writeHead(reply.statusCode,headers);reply.pipe(res);
  });
  upstream.on('error',()=>res.destroy());req.pipe(upstream);
 });
 const base=await startFlexiblePilotStaticWeb({server},directory,ephemeral?{port:0}:{});
 // Fresh sockets prevent Chromium replay on loss of headers on a reused socket.
 server.prependListener('request',(_req,res)=>res.setHeader('Connection','close'));
 return {server,base};
}

export async function bindSession(page,base,host){
 let taken=false;
 await page.context().route('**/*',route=>{
  const req=route.request();
  if(!req.url().startsWith(base+'/'))return route.abort();
  // Chromium keeps the current document on 204. A second document cannot
  // redeem the one-shot binding. Never intercept polling or a form submission.
  if(taken&&req.isNavigationRequest()&&req.method()==='GET'&&
     req.url()===base+'/'&&req.frame()===page.mainFrame()){
   return route.fulfill({status:204,headers:{'cache-control':'no-store'}});
  }
  return route.continue();
 });
 await page.exposeBinding('takeTravelerSession',({frame})=>{
  if(taken||frame!==page.mainFrame()||frame.url()!==base+'/')throw new Error('Session unavailable');
  taken=true;
  return host.accounts[0].token;
 });
}

// Track completed HTTP steps, not screen visibility. No bodies or credentials.
// Each host starts empty with one possible trip. Bind edits to the reopened trip.
function copySteps(requestId){
 const draft='/itineraries/'+requestId;
 const steps=[];
 const sequence=[
  ['GET 200 '+draft,'draft'],
  ['POST 201 '+draft+'/approve','saved'],
  ['GET 200 /me/trips','listed']
 ];
 function record(method,path,status){
  const event=method+' '+status+' '+path;
  if(steps.at(-1)==='listed'){
   const match=/^GET 200 (\/trips\/[a-f0-9-]+)\/model$/.exec(event);
   if(!match)return;
   const trip=match[1];
   sequence.push([event,'opened'],
    ['POST 200 '+trip+'/reference-visit-edit/preview','previewed'],
    ['POST 200 '+trip+'/reference-visit-edit/approve','edited'],
    ['GET 200 '+trip+'/model','readBack']);
  }
  const next=sequence[steps.length];
  if(next?.[0]===event)steps.push(next[1]);
 }
 return {record,summary:()=>steps.slice()};
}
export function copyProof(host,loseReply){
 const counts={submitted:0,dropped:0,readsAfterSubmit:0};
 const steps=copySteps(host.input.requestId);
 const submission=(req,url)=>req.method==='POST'&&url.pathname==='/itineraries/jobs';
 function intercept(req,res,url,reply){
  if(loseReply&&submission(req,url)&&counts.dropped===0&&reply.statusCode===202){
   counts.dropped++;
   res.destroy();
   return true;
  }
  res.once('finish',()=>{
   if(counts.submitted&&req.method==='GET'&&url.pathname==='/itineraries/jobs/'+host.input.requestId&&reply.statusCode===200){
    counts.readsAfterSubmit++;
   }
   steps.record(req.method,url.pathname,reply.statusCode);
  });
  return false;
 }
 // Count even a submission whose upstream connection fails before the headers.
 intercept.onRequest=(req,url)=>{if(submission(req,url))counts.submitted++};
 return {intercept,summary:()=>({...counts,injectedCalls:host.generationCalls(),httpSteps:steps.summary()})};
}
const copyMode=flag=>flag==='--simulate-copy'||flag==='--simulate-copy-loss';
async function selectHost(flag){
 if(copyMode(flag)){
  const {createPrivateCalibrationTest}=await import('../../tests/helpers/traveler-calibration.mjs');
  return createPrivateCalibrationTest();
 }
 if(flag==='--simulate'){
  const {createLiveCalibrationTest}=await import('../../tests/helpers/traveler-calibration.mjs');
  return createLiveCalibrationTest();
 }
 if(flag!=='--live'||process.env.RIHLA_CAL03_WEB!=='MAD-SEV-CAL-03-20270122')throw new Error('Explicit selection required');
 const {createWholeReferenceOperatorServer}=await import('../../server/reference-whole-device-fixture.mjs');
 return createWholeReferenceOperatorServer({env:process.env});
}

const recordings=new Map([
 ['--recover-cal04','MAD-SEV-CAL-04-20270122'],
 ['--recover-cal05','CPT-CAL-05-20270215'],
 ['--recover-cal06','PAR-CAL-06-20270202'],
 ['--recover-cal07','TYO-CAL-07-20270318'],
 ['--recover-cal08','IST-CAL-08-20270205']
]);
export const recordedCase=flag=>recordings.get(flag);

export async function selectTravelerCase(flag,runId){
 const {calibrationCase}=await import('../../server/reference-whole-calibration-cases.mjs');
 const item=calibrationCase(runId);
 if(!item)throw new Error('Unknown run');
 if(recordedCase(flag)){
  if(runId!==recordedCase(flag))throw new Error('Unexpected recording');
  const fixture=await import('../../server/reference-whole-device-fixture.mjs');
  const prefix='RIHLA_CAL'+item.number+'_';
  const create=fixture['createCal'+item.number+'RepairServer'];
  if(typeof create!=='function')throw new Error('Recorded server unavailable');
  const host=await create({directory:process.env[prefix+'COPY_DIR'],
   claimSha256:process.env[prefix+'CLAIM_SHA256'],reportSha256:process.env[prefix+'REPORT_SHA256']});
  return {item,host,mode:'recorded'};
 }
 if(flag==='--simulate'||flag==='--simulate-loss'){
  const {createCalibrationCaseTest}=await import('../../tests/helpers/traveler-calibration-cases.mjs');
  return {item,host:createCalibrationCaseTest(runId),mode:'rehearsal'};
 }
 const env=process.env;
 if(flag!=='--live'||env.RIHLA_WHOLE_PILOT_RUN!==runId||env.RIHLA_CALIBRATION_WEB!==runId||
    env.RIHLA_CAL03_WEB!==undefined)throw new Error('Explicit matching web case required');
 const {createWholeReferenceOperatorServer}=await import('../../server/reference-whole-device-fixture.mjs');
 return {item,host:createWholeReferenceOperatorServer({env}),mode:'live'};
}

async function launch(flag,directory,runId){
 const {chromium}=await import('playwright-core');
 const selected=runId===undefined?null:await selectTravelerCase(flag,runId);
 const host=selected?.host??await selectHost(flag);
 let web,browser;
 try{
  let proof;
  if(selected){
   proof=copyProof({input:selected.item.input,generationCalls:()=>host.generationCalls?.()??null},flag==='--simulate-loss');
  }else if(copyMode(flag)){
   proof=copyProof(host,flag==='--simulate-copy-loss');
  }
  web=await openLocalWeb(host,directory,proof?.intercept);
  const {HOME,PATH,DISPLAY,XAUTHORITY,WAYLAND_DISPLAY,XDG_RUNTIME_DIR}=process.env;
  browser=await chromium.launch({headless:false,executablePath:process.env.CHROME_BIN,
   env:{HOME,PATH,DISPLAY,XAUTHORITY,WAYLAND_DISPLAY,XDG_RUNTIME_DIR}});
  const page=await browser.newPage({serviceWorkers:'block'});
  const {bindCase}=await import('./traveler-web-metrics.mjs');
  const measure=selected?await bindCase(page,web.base,selected.item,selected.mode):null;
  await bindSession(page,web.base,host);
  await page.goto(web.base+'/');
  if(!page.isClosed())await once(page,'close');
  if(proof)console.log(JSON.stringify({...proof.summary(),...measure?.()}));
 }finally{
  web?.server.close();web?.server.closeAllConnections();
  await host.close();
  await browser?.close();
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await launch(process.argv[2],process.argv[3],process.argv[4])}catch{
  console.error('تعذر فتح المعايرة. تحقق من نسخة الويب المحلية وإعدادات التشغيل والاعتماد.');
  process.exitCode=1;
 }
}
