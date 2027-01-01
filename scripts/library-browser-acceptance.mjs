// Browser acceptance, isolated local fixture, no external provider calls.
// Chrome/Chromium executable must be installed. No added npm dependency.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLibraryFixture} from '../server/library-fixture.mjs';
import {readDevToolsPort} from './library-browser-port.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,timeout=15000){
 const end=Date.now()+timeout;
 while(Date.now()<end){if(await fn())return;await sleep(100)}
 throw Error('Browser acceptance timed out: '+label);
}
const chrome=process.env.RIHLA_BROWSER||['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(existsSync);
 if(!chrome)throw Error('Chrome/Chromium is required');
const fixture=createLibraryFixture(),profile=mkdtempSync(join(tmpdir(),'rihla-browser-'));
let child,ws,closeBrowser;
// Linux CI: isolate Chromium and its helper processes in their own group.
// Terminate the group even if the launcher already exited.
const grouped=process.platform!=='win32';
function signalBrowser(signal){
 if(!child?.pid)return;
 try{if(grouped)process.kill(-child.pid,signal);else if(child.exitCode===null&&child.signalCode===null)child.kill(signal)}
 catch(e){if(e.code!=='ESRCH')throw e}
}
async function stopBrowser(){
 if(!child)return;
 if(closeBrowser&&ws?.readyState===WebSocket.OPEN){
  try{await Promise.race([closeBrowser(),sleep(1000)])}catch{/* closing CDP socket is expected */}
 }
 ws?.close();
 if(child.exitCode===null&&child.signalCode===null)await Promise.race([once(child,'exit'),sleep(1000)]).catch(()=>{});
 signalBrowser('SIGTERM');
 await sleep(500);
 signalBrowser('SIGKILL');
 if(child.exitCode===null&&child.signalCode===null)await Promise.race([once(child,'exit'),sleep(2000)]).catch(()=>{});
 await sleep(200);
}
try{
 fixture.server.listen(0,'127.0.0.1');await once(fixture.server,'listening');
 const base='http://127.0.0.1:'+fixture.server.address().port;
 child=spawn(chrome,['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-extensions','--no-first-run','--no-default-browser-check','--no-proxy-server','--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe'],detached:grouped});
 let startupLog='';child.stderr.on('data',chunk=>{startupLog=(startupLog+chunk.toString()).slice(-4000)});
 let exited=false;child.on('error',()=>{exited=true});child.on('exit',()=>{exited=true});
 const portFile=join(profile,'DevToolsActivePort');let port=null;
 try{await until(()=>{
  if(exited)throw new Error('Browser failed to start');
  port=readDevToolsPort(portFile);
  return port!==null;
 },'Chrome startup',45000)}catch(e){console.error('Chromium startup diagnostics:',startupLog);throw e}
 const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 const target=pages.find(x=>x.type==='page');assert.ok(target);
 ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true})});
 let seq=0;const pending=new Map(),errors=[];
 function cdp(method,params={}){
  return new Promise((resolve,reject)=>{
   const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error('CDP timeout: '+method))},15000);
   pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
 }
 ws.addEventListener('message',event=>{
  const m=JSON.parse(event.data);
  if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);clearTimeout(p.timer);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result)}}
  if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);
  if(m.method==='Page.javascriptDialogOpening')void cdp('Page.handleJavaScriptDialog',{accept:true}).catch(e=>errors.push(e.message));
 });
 closeBrowser=()=>{ws.send(JSON.stringify({id:++seq,method:'Browser.close'}));return sleep(500)};
 await cdp('Page.enable');await cdp('Runtime.enable');
 await cdp('Page.navigate',{url:base+'/library-admin/'});
 async function evaluate(expression){
  const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails)throw Error('DOM evaluation failed: '+r.exceptionDetails.text);
  return r.result.value;
 }
 const q=x=>JSON.stringify(x);
 const wait=(expression,label)=>until(()=>evaluate(expression),label);
 const click=selector=>evaluate('document.querySelector('+q(selector)+').click()');
 const fill=(selector,value)=>evaluate('(()=>{const n=document.querySelector('+q(selector)+');n.value='+q(value)+';n.dispatchEvent(new Event("change",{bubbles:true}));return n.value})()');
 const text=(selector,value)=>'document.querySelector('+q(selector)+')?.textContent.includes('+q(value)+')';
 const section=async resource=>{
  await click('[data-resource="'+resource+'"]');
  await wait('document.querySelector("[data-resource='+resource+']")?.getAttribute("aria-current")==="true" && document.querySelector("#content").children.length>0','section '+resource);
 };
 const login=async name=>{
  await wait('document.readyState==="complete" && document.documentElement.dataset.libraryReady==="true" && !!document.querySelector("#token")','login form and module readiness');
  await fill('#token',fixture.accounts[name].token);await click('#login button');
  try{await wait('!document.querySelector("#workspace").hidden && document.querySelector("#content").children.length>0','login '+name)}catch(e){console.error('Login diagnostics:',await evaluate('JSON.stringify({ready:document.readyState,notice:document.querySelector("#notice")?.textContent,workspaceHidden:document.querySelector("#workspace")?.hidden})'),errors);throw e}
 };
 const logout=async()=>{await click('#logout');await wait('document.querySelector("#workspace").hidden','logout')};
 const choose=async(name,query,value)=>{
  const selector='[data-field="'+name+'"]';
  if(query!==null)await fill('[data-search-for="'+name+'"]',query);
  await evaluate('document.querySelector('+q(selector)+').closest(".picker").querySelector("button").click()');
  await wait('Array.from(document.querySelector('+q(selector)+').options).some(o=>o.value==='+q(value)+')','picker '+name);
  await fill(selector,value);
 };
 await login('editor');
 assert.equal(await evaluate('document.documentElement.dir'),'rtl');
 assert.equal(await evaluate('!!document.querySelector("[data-resource=audit]")'),false);
 await wait(text('#content','Synthetic museum'),'catalog initial');
 await section('drafts');await choose('policyId',null,'fixture');
 for(const [name,value] of Object.entries({sourceKey:'browser-park',destination:'City',name:'Browser park',sourceUrl:'https://example.org/culture/browser-park',checkedAt:'2027-01-03T10:00',city:'City',country:'ES'}))await fill('[data-field="'+name+'"]',value);
 await click('.create button:not([type=button])');
 await wait(text('#content','Browser park'),'draft created');await logout();
 await login('approver');await section('drafts');
 await wait(text('#content','Browser park'),'independent draft review');
 await evaluate('Array.from(document.querySelectorAll(".record button")).find(b=>b.textContent==="اعتماد").click()');
 await wait(text('#content','لا توجد سجلات'),'draft approved');
 await section('catalog');await wait(text('#content','Browser park'),'published catalog entry');
 await logout();await login('editor');await section('exclusions');
 await choose('itemId','museum',fixture.itemId);
 await fill('[data-field="until"]','2027-01-05T00:00');
 await click('.create button:not([type=button])');
 await wait(text('#content','safety_review')+' || '+text('#content','temporary_closure'),'exclusion submitted');
 await logout();await login('approver');await section('exclusions');
 await evaluate('Array.from(document.querySelectorAll(".record button")).find(b=>b.textContent==="اعتماد").click()');
 await wait(text('#content','إعادة الإتاحة'),'exclusion approved');
 await section('catalog');await fill('#status','excluded');await click('#catalog-filter button');
 await wait(text('#content','Synthetic museum')+' && !'+text('#content','Browser park'),'excluded catalog filter');
 fixture.removeRole('approver');await click('#refresh');
 await wait('document.querySelector("#workspace").hidden && document.querySelector("#content").children.length===0','revoked role clears view');
 assert.deepEqual(errors,[]);
 console.log('PASS: actual Chromium Arabic admin catalog, source and item selection, draft approval, exclusion and revoked-role handling');
}finally{
 try{await stopBrowser()}finally{
  if(fixture.server.listening)await new Promise(r=>fixture.server.close(r));fixture.cleanup();
  rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150});
 }
}
