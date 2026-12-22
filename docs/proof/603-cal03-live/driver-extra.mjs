import {createRequire} from 'node:module';
const {chromium}=createRequire('/tmp/t603/pw/x.cjs')('playwright-core');
import {createServer,request} from 'node:http';import {readFileSync,chmodSync,realpathSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';import {isDeepStrictEqual as eq} from 'node:util';
const R='/tmp/t603/branch/';let external=0;const real=globalThis.fetch;
globalThis.fetch=(u,o)=>String(u).startsWith('http://127.0.0.1')?real(u,o):(external++,Promise.reject(Error('blocked')));
const {createWholeReferenceOperatorServer,syntheticPlan}=await import(R+'server/reference-whole-device-fixture.mjs');
const {CALIBRATION_RUN,REHEARSAL}=await import(R+'server/reference-whole-pilot-selection.mjs');
const {openUsageLedger}=await import(R+'server/provider-usage.mjs');
const {startFlexiblePilotStaticWeb}=await import(R+'server/flexible-pilot-web-static.mjs');
const records=[];const PLACE='متحف برادو',FIX='موعد محمي — معايرة',MARK='زيارة من رد النموذج ٧٧';
const ok=(n,c,x='')=>console.log((c?'PASS ':'FAIL ')+n,x);const esc=s=>s.replace(/[\u2066-\u2069\u200e\u200f]/g,'');
export function host(over={},mutate){ // own transport, records what the "provider" receives
 const dir=realpathSync(mkdtempSync('/tmp/t603/cal-')),sent=[];
 const transport=async(url,o)=>{if(mutate==='timeout'){sent.push({b:JSON.parse(o.body)});await new Promise(r=>setTimeout(r,30));o.signal.throwIfAborted()}const b=JSON.parse(o.body);sent.push({url,b});
  const claims=syntheticPlan({id:/protectedActivityId|"id":"([^"]+)"/.exec('')?.[1],title:FIX,start:900,durationMinutes:60,...own});
  claims.days[1].visits[1].place.name=PLACE;claims.days[0].visits[0].title=MARK;typeof mutate==='function'&&mutate(claims);
  return {ok:true,json:async()=>({status:'completed',model:'gpt-6.2-sol',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(claims).replaceAll('2026-12-','2027-01-')}]}]})}};
 let own={};
 const env={[REHEARSAL]:transport,RIHLA_WHOLE_PILOT_RUN:CALIBRATION_RUN,RIHLA_REFERENCE_PILOT:'1',RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only',RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_REFERENCE_PILOT_DIR:dir,RIHLA_USAGE_DB:dir+'/CAL03.usage.sqlite',RIHLA_CAL03_WEB:CALIBRATION_RUN,RIHLA_REFERENCE_PILOT_DURABLE_TRIPS:'1',...over};
 const ledger=openUsageLedger(env.RIHLA_USAGE_DB);
 return import(R+'server/reference-whole-input.mjs').then(async m=>{const {wholeReferencePilotCase}=await import(R+'server/reference-whole-pilot-report.mjs');
  own=m.referenceWholeInput(wholeReferencePilotCase(env).input).ownedAppointments[0];
  transport.simulateTimeout=mutate==='timeout';const {wholePilotPreflight}=await import(R+'server/reference-whole-pilot-runner.mjs');
  const receipt=(at=Date.now(),exp=at+1800000)=>{const p=wholePilotPreflight(env);writeFileSync(dir+'/'+CALIBRATION_RUN+'.test.json',JSON.stringify({version:1,scope:'cal03_injected_test',runId:CALIBRATION_RUN,requestId:'33333333-3333-4333-8333-333333333333',model:'gpt-6.2-sol',requestFingerprint:p.requestFingerprint,timeoutMs:p.plan.settings.timeoutMs,attempts:1,usageDatabase:env.RIHLA_USAGE_DB,approvedAt:at,expiresAt:exp,decisionRef:'test'}),{mode:0o600})};
  let noReceipt='opened';try{createWholeReferenceOperatorServer({env,ledger,fetcher:transport})}catch(e){noReceipt=e.code}
  receipt();const make=()=>createWholeReferenceOperatorServer({env,ledger,fetcher:transport});const s=make();const input=wholeReferencePilotCase(env).input;return {s,sent,input,receipt,make,noReceipt,env,close:async()=>{await s.close();ledger.close();rmSync(dir,{recursive:true,force:true})}}});
}
let shotN=0;
async function run(b,name,drop,width){let k=0;const shot=async n=>{await pg.waitForTimeout(300);await pg.screenshot({path:`/tmp/t603/proof/live/${name}-${width}-${String(++k).padStart(2,'0')}-${n}.png`})};
 const h=await host(),up=await h.s.listen(),log=[],dropped={n:0};
 const server=createServer(async(q,s)=>{s.setHeader('Connection','close');const ch=[];for await(const c of q)ch.push(c);const body=Buffer.concat(ch),hd={...q.headers};delete hd.connection;
  const u=request(up+q.url,{method:q.method,headers:hd,agent:false},r=>{const o=[];r.on('data',c=>o.push(c));r.on('end',()=>{const d=Buffer.concat(o),e={m:q.method,p:q.url,s:r.statusCode,body:body.length?JSON.parse(body):undefined};try{e.data=JSON.parse(d)}catch{}log.push(e);
   if(drop&&e.m==='POST'&&drop.test(e.p)&&e.s<300&&!dropped.n++){e.d=1;s.destroy();return}s.writeHead(r.statusCode,{'Content-Type':'application/json','Content-Length':d.length});s.end(d)})});u.on('error',()=>s.destroy());u.end(body)});
 const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/out-re');server.prependListener('request',(_q,s)=>s.setHeader('Connection','close'));
 const ctx=await b.newContext({viewport:{width,height:900},timezoneId:'Asia/Riyadh'}),pg=await ctx.newPage();let issued=0;
 await pg.exposeBinding('takeTravelerSession',()=>{issued++;return h.s.accounts[0].token});pg.setDefaultTimeout(9000);
 const T=n=>pg.getByText(n,{exact:true}).first(),L=n=>pg.getByLabel(n,{exact:true}).first();
 const thrice=async n=>{await T(n).waitFor();await T(n).evaluate(e=>{const x=e.closest('[role=button]')||e;x.click();x.click();x.click()})};
 const n=(m,re)=>log.filter(e=>e.m===m&&re.test(e.p)).length;const text=async()=>esc(await pg.locator('body').innerText());
 console.log('=== '+name+' @'+width);
 try{
  await pg.goto(base+'/');await L('إلى أين؟').waitFor();const first=await text();
  await shot('home');ok('traveler home, calibration label, no address/token field',/محاكاة المعايرة الحية · دون إنفاق/.test(first)&&!/رمز|عنوان الخادم|إعدادات التطوير/.test(first));
  await L('إلى أين؟').fill('مدريد وإشبيلية');await pg.keyboard.press('Enter');await T('تاريخ أو تاريخان').click();
  for(let i=0;i<3&&!await L('2027-01-22').isVisible().catch(()=>false);i++){const next=pg.getByLabel(/الشهر التالي/).first();await next.click()}
  await L('2027-01-22').click();await L('2027-01-25').click();await L('الانطلاق من').fill('الرياض');await L('زيادة البالغون').click();await T('أعدّ رحلتي').click();
  // wrong case first: no appointment. Must be refused without reaching the transport
  if(name==='normal'){await T('اقترح البرنامج').click();await pg.waitForTimeout(1500);ok('request without the appointment is not sent',n('POST',/jobs$/)===0&&h.sent.length===0)}
  await T('تفاصيل إضافية (اختياري)').click();await T('+ أضف موعدًا ثابتًا').click();await L('اسم الموعد').fill(FIX);await L('المكان').fill(PLACE);
  await pg.getByText(/اليوم 2 · 23/).first().click();await L('الساعة 15').click();await L('الدقيقة 00').click();await T('أضفه').click();await T('إسبانيا · Madrid').click();
  await shot('request');await thrice('اقترح البرنامج');
  if(drop&&/jobs/.test(drop.source)){const r=T('استرجع الطلب السابق دون بحث جديد');await r.waitFor({timeout:20000});await shot('lost-reply');await thrice('استرجع الطلب السابق دون بحث جديد')}
  await T('احفظ الرحلة').waitFor({timeout:20000});
  await shot('model-plan');const post=log.find(e=>e.m==='POST');
  ok('one job POST, one transport call',n('POST',/jobs$/)===1&&h.sent.length===1);
  const raw=JSON.stringify(h.sent[0].b);
  ok('provider body carries traveler context',['الرياض','مدريد وإشبيلية','2027-01-22','2027-01-25',FIX,PLACE].every(x=>raw.includes(x)),`model=${h.sent[0].b.model} tools=${h.sent[0].b.max_tool_calls} out=${h.sent[0].b.max_output_tokens}`);
  ok('typed fixed appointment sent',eq(post.body.fixedAppointments,[{date:'2027-01-23',title:FIX,place:PLACE,start:900,duration:60}])&&!post.body.planning.basePlace);
  ok('plan shows model title verbatim',(await text()).includes(MARK));
  await pg.getByRole('checkbox').last().click();await thrice('احفظ الرحلة');await pg.waitForTimeout(2500);
  await shot('saved');ok('one save',n('POST',/itineraries\/[^/]+\/approve$/)===1&&h.s.inspectOwner(h.s.accounts[0].id).trips===1);
  await pg.reload();await pg.waitForTimeout(1500);await pg.getByText(/رحلاتي/).last().click();await T('افتح البرنامج').click();await pg.getByRole('tab',{name:/اليوم 2/}).first().click();await T(FIX).waitFor();
  await shot('reopened-before');const M=()=>log.filter(e=>/\/model$/.test(e.p)&&e.s===200).at(-1).data,before=M();
  await T('معاينة وقت آخر').click();await L('الساعة 12').click();await thrice('معاينة التعديل');await thrice('حفظ التعديل');await pg.waitForTimeout(2500);
  await shot('edited');ok('edit confirmed, one approve',/حُفظ وقت الزيارة/.test(await text())&&n('POST',/visit-edit\/approve$/)===1);
  await pg.reload();await pg.waitForTimeout(1500);await pg.getByText(/رحلاتي/).last().click();await T('افتح البرنامج').click();await pg.getByRole('tab',{name:/اليوم 2/}).first().click();await T(FIX).waitFor();
  const after=M(),v=m=>m.journey.referencePlan.days[1].visits;const rest=m=>{const c=structuredClone(m.journey);c.referencePlan.days.splice(1,1);return c};
  ok('visit 10→12, fixed identical, rest identical',v(before)[0].start===600&&v(after)[0].start===720&&eq(v(before)[1],v(after)[1])&&v(after)[1].start===900&&eq(rest(before),rest(after)),`rev ${before.revision}→${after.revision}`);
  ok('UI 15:00–16:00 after reopen',/15:00 ?– ?16:00/.test(await text()));ok('still one transport call, no external',h.sent.length===1&&external===0,'sessions issued '+issued);
  await pg.getByText(FIX).last().scrollIntoViewIfNeeded();await shot('reopened-after');
 }catch(e){console.log('FAIL step',e.message.slice(0,250));console.log((await text()).slice(-500).replace(/\n/g,' | '))}
 records.push({run:name,width,providerCalls:h.sent.length,requests:log.map(({m,p,s,d})=>({method:m,path:p,status:s,...(d?{replyDropped:true}:{})}))});
 console.log('  writes:',log.filter(e=>e.m!=='GET').map(e=>e.p.replace(/[0-9a-f-]{36}/,'ID')+' '+e.s+(e.d?' DROPPED':'')).join(' , '));
 await ctx.close();server.close();server.closeAllConnections();await h.close();
}
async function fillCase(pg,base){const T=n=>pg.getByText(n,{exact:true}).first(),L=n=>pg.getByLabel(n,{exact:true}).first();await pg.goto(base+'/');await L('إلى أين؟').fill('مدريد وإشبيلية');await pg.keyboard.press('Enter');await T('تاريخ أو تاريخان').click();for(let i=0;i<3&&!await L('2027-01-22').isVisible().catch(()=>false);i++)await pg.getByLabel(/الشهر التالي/).first().click();
 await L('2027-01-22').click();await L('2027-01-25').click();await L('الانطلاق من').fill('الرياض');await L('زيادة البالغون').click();await T('أعدّ رحلتي').click();await T('تفاصيل إضافية (اختياري)').click();await T('+ أضف موعدًا ثابتًا').click();await L('اسم الموعد').fill(FIX);await L('المكان').fill(PLACE);await pg.getByText(/اليوم 2 · 23/).first().click();await L('الساعة 15').click();await L('الدقيقة 00').click();await T('أضفه').click();await T('إسبانيا · Madrid').click()}
mkdirSync('/tmp/t603/proof/live',{recursive:true});
const b=await chromium.launch({executablePath:readFileSync('/tmp/t603/chrome','utf8').trim()});
// real launcher binding: reload
{const {openLocalWeb,bindSession}=await import(R+'mobile/scripts/launch-traveler-calibration.mjs');const h=await host();const w=await openLocalWeb(h.s,'/tmp/t603/out-re');const c=await b.newContext({viewport:{width:390,height:900}}),pg=await c.newPage();await bindSession(pg,w.base,h.s);await pg.goto(w.base+'/');await pg.waitForTimeout(2500);const a=/إلى أين/.test(await pg.locator('body').innerText())||await pg.getByLabel('إلى أين؟').count()>0;await pg.reload();await pg.waitForTimeout(2500);console.log('LAUNCHER first load ok',a,'| after F5:',esc(await pg.locator('body').innerText()).replace(/\n/g,' | ').slice(0,200));await pg.screenshot({path:'/tmp/t603/proof/live/launcher-after-reload.png'});await c.close();w.server.close();w.server.closeAllConnections();await h.close()}

// review after reload through trips
{const h=await host({},c=>{c.days[1].visits[1].start=840}),up=await h.s.listen();let posts=0;const server=createServer(async(q,s)=>{s.setHeader('Connection','close');const ch=[];for await(const c of q)ch.push(c);if(q.method==='POST')posts++;const r=await fetch(up+q.url,{method:q.method,headers:{Authorization:q.headers.authorization??'','Content-Type':'application/json'},...(ch.length?{body:Buffer.concat(ch)}:{})});const d=await r.text();s.writeHead(r.status,{'Content-Type':'application/json'});s.end(d)});
 const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/out-re');const c=await b.newContext({viewport:{width:390,height:900},timezoneId:'Asia/Riyadh'}),pg=await c.newPage();pg.setDefaultTimeout(8000);await pg.exposeBinding('takeTravelerSession',()=>h.s.accounts[0].token);
 await fillCase(pg,base);await pg.getByText('اقترح البرنامج',{exact:true}).first().click();await pg.getByText(/غيّر المقترح/).first().waitFor();await pg.reload();await pg.waitForTimeout(2000);await pg.getByText(/رحلاتي/).last().click();await pg.waitForTimeout(1500);console.log('TRIPS after reload:',esc(await pg.locator('body').innerText()).replace(/\n/g,' | ').slice(0,300));
 const r=pg.getByText(/استرجع/).first();if(await r.count()){await r.click();await pg.waitForTimeout(2500);console.log('  recovered:',/غيّر المقترح/.test(await pg.locator('body').innerText()),esc(await pg.locator('body').innerText()).replace(/\n/g,' | ').slice(60,300))}console.log('  posts',posts,'calls',h.sent.length);await c.close();server.close();server.closeAllConnections();await h.close()}
// charge notice at the request step of the real live build (GET only)
{const h=await host();const u=await h.s.listen();const health={...await (await fetch(u+'/health')).json(),providerResponses:'operator-pilot',openaiConfigured:true};let posts=0;const server=createServer((q,s)=>{if(q.method!=='GET')posts++;s.setHeader('Content-Type','application/json');if(q.url==='/health')return s.end(JSON.stringify(health));fetch(u+q.url,{headers:{Authorization:q.headers.authorization??''}}).then(async r=>{s.writeHead(r.status);s.end(await r.text())})});
 const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/out-live');const c=await b.newContext({viewport:{width:390,height:900},timezoneId:'Asia/Riyadh'}),pg=await c.newPage();pg.setDefaultTimeout(8000);await pg.exposeBinding('takeTravelerSession',()=>h.s.accounts[0].token);await fillCase(pg,base);const n=pg.getByText(/ترسل طلبًا مدفوعًا/).first();console.log('CHARGE notice at request step',await n.isVisible(),'posts',posts);await n.scrollIntoViewIfNeeded();await pg.screenshot({path:'/tmp/t603/proof/live/live-page-charge-notice.png'});await c.close();server.close();server.closeAllConnections();await h.close()}
await b.close();console.log('external',external);process.exit()
