import {openGeneralOperatorAccess} from '../../server/reference-general-operator-access.mjs';

// The caller owns the index. Keep it on the host across private session restarts.
export function openTestAnswerOperator(directory,options){
 if(options.testOnly!==true||options.travelerAnswer!==true||options.liveEnabled)throw new Error('Test answer mode required');
 const access=openGeneralOperatorAccess(directory,options);
 return {access,testOnly:true,travelerAnswer:true,libraryIndex:options.libraryIndex};
}

// Establish the single-use cookie before rendering the first traveler page.
// Neither credentials nor scenario data enter the page URL or a browser binding.
export async function enterTravelerWeb(page,web){
 const login=await page.request.post(web.base+'/general/login',{headers:{Authorization:'Bearer '+web.ticket},maxRedirects:0});
 if(!login.ok())throw new Error('Local session unavailable');
 await page.goto(web.base+'/');
}

// Imported by the owner launcher only after it has acquired a scoped session.
// Closing the window closes the loopback server, not the durable owner ledger.
export async function startGeneralOperator(directory,{access,owner,requestId,libraryIndex,recoveryOnly=false,testOnly=false,travelerAnswer=['--test-answer','--live-answer'].includes(process.argv[2])},options){
 const {ownerSession}=await import('./general-owner.mjs');
 if(recoveryOnly&&!requestId)throw new Error('Existing request required');
 const session=await ownerSession(access,owner,requestId,travelerAnswer);
 const {openGeneralOperatorWeb}=await import('./general-web-host.mjs');
 const index=testOnly===true&&travelerAnswer===true?libraryIndex??options?.libraryIndex:undefined;
 return openGeneralOperatorWeb(directory,session,{...options,libraryIndex:index,recoveryOnly,testOnly,answerEntry:travelerAnswer});
}
export async function launchGeneralOperator(directory,{executablePath,...settings},observe){
 const {chromium}=await import('playwright-core');
 const web=await startGeneralOperator(directory,settings);
 let browser;
 try{
  browser=await chromium.launch({executablePath,headless:false});
  const page=await browser.newPage({serviceWorkers:'block'});
  await enterTravelerWeb(page,web);
  if(settings.testOnly===true&&observe)await observe(page);
  else await page.waitForEvent('close',{timeout:0});
 }finally{
  try{await browser?.close()}finally{await web.close()}
 }
}
