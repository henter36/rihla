// Local operator only. Use a trusted Expo web export of traveler-live-rehearsal
// (--simulate) or traveler-live-calibration (--live). Neither option clicks submit.
// node mobile/scripts/launch-traveler-calibration.mjs --simulate /absolute/export
// Install playwright-core locally and set CHROME_BIN to a trusted Chrome executable.
import {createServer,request} from 'node:http';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {startFlexiblePilotStaticWeb} from '../../server/flexible-pilot-web-static.mjs';

export async function openLocalWeb(host,directory,intercept){
 const backend=await host.listen();
 const server=createServer((req,res)=>{
  const url=new URL(req.url,backend);
  if(url.origin!==backend){res.writeHead(403);res.end();return}
  const upstream=request(url,{method:req.method,headers:req.headers},reply=>{
   if(intercept?.(req,res,url,reply)){reply.resume();return}
   const headers={...reply.headers,connection:'close'};
   delete headers['keep-alive'];
   res.writeHead(reply.statusCode,headers);reply.pipe(res);
  });
  upstream.on('error',()=>res.destroy());req.pipe(upstream);
 });
 const base=await startFlexiblePilotStaticWeb({server},directory);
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

async function selectHost(flag){
 if(flag==='--simulate'){
  const {createLiveCalibrationTest}=await import('../../tests/helpers/traveler-calibration.mjs');
  return createLiveCalibrationTest();
 }
 if(flag!=='--live'||process.env.RIHLA_CAL03_WEB!=='MAD-SEV-CAL-03-20270122')throw new Error('Explicit selection required');
 const {createWholeReferenceOperatorServer}=await import('../../server/reference-whole-device-fixture.mjs');
 return createWholeReferenceOperatorServer({env:process.env});
}

async function launch(flag,directory){
 const {chromium}=await import('playwright-core');
 const host=await selectHost(flag);
 let web,browser;
 try{
  web=await openLocalWeb(host,directory);
  const {HOME,PATH,DISPLAY,XAUTHORITY,WAYLAND_DISPLAY,XDG_RUNTIME_DIR}=process.env;
  browser=await chromium.launch({headless:false,executablePath:process.env.CHROME_BIN,
   env:{HOME,PATH,DISPLAY,XAUTHORITY,WAYLAND_DISPLAY,XDG_RUNTIME_DIR}});
  const page=await browser.newPage({serviceWorkers:'block'});
  await bindSession(page,web.base,host);
  await page.goto(web.base+'/');
  if(!page.isClosed())await once(page,'close');
 }finally{
  web?.server.close();web?.server.closeAllConnections();
  await host.close();
  await browser?.close();
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await launch(process.argv[2],process.argv[3])}catch{
  console.error('تعذر فتح المعايرة. تحقق من نسخة الويب المحلية وإعدادات التشغيل والاعتماد.');
  process.exitCode=1;
 }
}
