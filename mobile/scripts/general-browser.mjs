// Establish the single-use cookie before rendering the first traveler page.
// Neither credentials nor scenario data enter the page URL or a browser binding.
export async function enterTravelerWeb(page,web){
 const login=await page.request.post(web.base+'/general/login',{headers:{Authorization:'Bearer '+web.ticket},maxRedirects:0});
 if(!login.ok())throw new Error('Local session unavailable');
 await page.goto(web.base+'/');
}

// Imported by the owner launcher only after it has acquired a scoped session.
// Closing the window closes the loopback server, not the durable owner ledger.
export async function startGeneralOperator(directory,{access,owner,requestId},options){
 const {ownerSession}=await import('./general-owner.mjs');
 const session=await ownerSession(access,owner,requestId);
 const {openGeneralOperatorWeb}=await import('./general-web-host.mjs');
 return openGeneralOperatorWeb(directory,session,options);
}
export async function launchGeneralOperator(directory,{access,owner,requestId,executablePath}){
 const {chromium}=await import('playwright-core');
 const web=await startGeneralOperator(directory,{access,owner,requestId});
 let browser;
 try{
  browser=await chromium.launch({executablePath,headless:false});
  const page=await browser.newPage({serviceWorkers:'block'});
  await enterTravelerWeb(page,web);
  await page.waitForEvent('close',{timeout:0});
 }finally{
  try{await browser?.close()}finally{await web.close()}
 }
}
