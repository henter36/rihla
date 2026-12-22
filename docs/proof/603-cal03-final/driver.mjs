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
mkdirSync('/tmp/t603/proof/live',{recursive:true});
async function fillCase(pg,base){const T=n=>pg.getByText(n,{exact:true}).first(),L=n=>pg.getByLabel(n,{exact:true}).first();await pg.goto(base+'/');await L('إلى أين؟').fill('مدريد وإشبيلية');await pg.keyboard.press('Enter');await T('تاريخ أو تاريخان').click();for(let i=0;i<3&&!await L('2027-01-22').isVisible().catch(()=>false);i++)await pg.getByLabel(/الشهر التالي/).first().click();
 await L('2027-01-22').click();await L('2027-01-25').click();await L('الانطلاق من').fill('الرياض');await L('زيادة البالغون').click();await T('أعدّ رحلتي').click();await T('تفاصيل إضافية (اختياري)').click();await T('+ أضف موعدًا ثابتًا').click();await L('اسم الموعد').fill(FIX);await L('المكان').fill(PLACE);await pg.getByText(/اليوم 2 · 23/).first().click();await L('الساعة 15').click();await L('الدقيقة 00').click();await T('أضفه').click();await T('إسبانيا · Madrid').click()}
const b=await chromium.launch({executablePath:readFileSync('/tmp/t603/chrome','utf8').trim()});
await run(b,'normal',null,390);await run(b,'normal',null,320);await run(b,'lost-job',/jobs$/,390);await run(b,'lost-save',/itineraries\/[^/]+\/approve$/,390);await run(b,'lost-edit',/visit-edit\/approve$/,390);
// session
{const h=await host(),u=await h.s.listen(),st=async(p,t,o={})=>(await fetch(u+p,{...o,headers:{...(t?{Authorization:'Bearer '+t}:{}),'Content-Type':'application/json'}})).status;
 const forged='rihla-fixture-'+'0'.repeat(64);const r=[];for(const t of [undefined,forged])for(const p of ['/me/trips','/itineraries/request-id'])r.push(await st(p,t));
 r.push(await st('/itineraries/jobs',forged,{method:'POST',body:'{}'}));ok('no token / forged token → 401, transport untouched',r.every(x=>x===401)&&h.sent.length===0,r.join());await h.close()}

console.log('host without receipt:',(await (async()=>{const h=await host();const n=h.noReceipt;await h.close();return n})()));
// health mismatch both directions
for(const [n,build,patch] of [['live-page-on-test-host','out-live',{}],['rehearsal-page-on-live-host','out-re',{providerResponses:'operator-pilot',openaiConfigured:true}],['live-page-other-run','out-live',{providerResponses:'operator-pilot',openaiConfigured:true,liveCalibrationRun:'MAD-SEV-WHOLE-02-20261219'}],['live-page-on-live-host','out-live',{providerResponses:'operator-pilot',openaiConfigured:true}]]){
 let took=0,gets=[];const h=await host();const u=await h.s.listen();const health={...await (await fetch(u+'/health')).json(),...patch};const tok=h.s.accounts[0].token;
 const server=createServer((q,s)=>{gets.push(q.method+' '+q.url);s.setHeader('Content-Type','application/json');if(q.url==='/health')return s.end(JSON.stringify(health));fetch(u+q.url,{headers:{Authorization:q.headers.authorization??''}}).then(async r=>{s.writeHead(r.status);s.end(await r.text())})});
 const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/'+build);const c=await b.newContext({viewport:{width:390,height:900}}),pg=await c.newPage();await pg.exposeBinding('takeTravelerSession',()=>{took++;return tok});
 await pg.goto(base+'/');await pg.waitForTimeout(3000);if(n==='live-page-on-live-host'){await pg.getByLabel('إلى أين؟').first().fill('مدريد وإشبيلية');await pg.keyboard.press('Enter');await pg.waitForTimeout(800);await pg.getByText('اقترح البرنامج',{exact:true}).last().scrollIntoViewIfNeeded().catch(()=>{})}
 await pg.screenshot({path:`/tmp/t603/proof/live/${n}.png`});const t=esc(await pg.locator('body').innerText());
 console.log('HOST',n,'| refused',/غير متاحة/.test(t),'| session',took,'| paid banner',/طلب مدفوع واحد/.test(t),'| charge notice',/ترسل طلبًا مدفوعًا/.test(t),'| gets',gets.filter(x=>!/favicon/.test(x)).length,'posts',gets.filter(x=>x.startsWith('POST')).length);await c.close();server.close();server.closeAllConnections();await h.close()}
// review outcomes in the traveler UI
for(const [n,m,re] of [['moved',c=>{c.days[1].visits[1].start=840},/غيّر المقترح الموعد المحمي/],['missing',c=>{c.days[1].legs.splice(1,1)},/ينقص المقترح انتقال/],['timeout','timeout',/انتهت مهلة/]]){
 const h=await host({},m),up=await h.s.listen();const L0=[];const server=createServer(async(q,s)=>{s.setHeader('Connection','close');const ch=[];for await(const c of q)ch.push(c);const r=await fetch(up+q.url,{method:q.method,headers:{Authorization:q.headers.authorization??'','Content-Type':'application/json'},...(ch.length?{body:Buffer.concat(ch)}:{})});const d=await r.text();L0.push(q.method+' '+q.url.replace(/[0-9a-f-]{36}/,'ID')+' '+r.status);s.writeHead(r.status,{'Content-Type':'application/json'});s.end(d)});
 const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/out-re');const c=await b.newContext({viewport:{width:390,height:900},timezoneId:'Asia/Riyadh'}),pg=await c.newPage();pg.setDefaultTimeout(9000);await pg.exposeBinding('takeTravelerSession',()=>h.s.accounts[0].token);
 try{await fillCase(pg,base);const P=pg.getByText('اقترح البرنامج',{exact:true}).first();await P.evaluate(e=>{const x=e.closest('[role=button]')||e;x.click();x.click();x.click()});await pg.getByText(re).first().waitFor({timeout:20000});const t=esc(await pg.locator('body').innerText());await pg.screenshot({path:`/tmp/t603/proof/live/review-${n}.png`,fullPage:true});
  await pg.reload();await pg.waitForTimeout(2500);const t2=esc(await pg.locator('body').innerText());await pg.screenshot({path:`/tmp/t603/proof/live/review-${n}-after-reload.png`});
  console.log('REVIEW',n,'| calls',h.sent.length,'| POST',L0.filter(x=>x.startsWith('POST')).join(),'| save button',/احفظ الرحلة|اعتمد/.test(t),'| calendar',/مقترح للقراءة فقط/.test(t),'| trips',h.s.inspectOwner(h.s.accounts[0].id).trips,'\n   ',t.split('\n').slice(3,14).join(' | ').slice(0,500),'\n    reload:',t2.replace(/\n/g,' | ').slice(0,300))}catch(e){console.log('FAIL review',n,e.message.slice(0,200),esc(await pg.locator('body').innerText()).slice(-400).replace(/\n/g,' | '))}
 await c.close();server.close();server.closeAllConnections();await h.close()}
// restart, second attempt, expired receipt
{const h=await host();let u=await h.s.listen();const J=(s,u)=>({H:{Authorization:'Bearer '+s.accounts[0].token,'Content-Type':'application/json'},u});let k=J(h.s,u);const id='33333333-3333-4333-8333-333333333333';
 const send=async k=>(await fetch(k.u+'/itineraries/jobs',{method:'POST',headers:k.H,body:JSON.stringify(h.input)})).status;const st=async k=>{let j;for(let i=0;i<40;i++){j=await (await fetch(k.u+'/itineraries/jobs/'+id,{headers:k.H})).json();if(j.status!=='running')break;await new Promise(r=>setTimeout(r,100))}return j.status};
 console.log('RESTART first',await send(k),await st(k),'calls',h.sent.length);await h.s.close();
 let s2=h.make();k=J(s2,await s2.listen());console.log('  after restart status',await st(k),'second POST',await send(k),await st(k),'calls',h.sent.length);
 h.receipt(Date.now()-3000000,Date.now()+900);await new Promise(r=>setTimeout(r,1200));console.log('  same host after expiry: status',await st(k),'POST',await send(k),'calls',h.sent.length);await s2.close();
 const s3=h.make();const k3=J(s3,await s3.listen());console.log('  reopened after expiry:',await st(k3),'POST',await send(k3),'approve',(await fetch(k3.u+'/itineraries/'+id+'/approve',{method:'POST',headers:k3.H,body:'{}'})).status,'old token',(await fetch(k3.u+'/me/trips',{headers:k.H})).status,'calls',h.sent.length);await s3.close();await h.close()}
// expired: saved+edited trip in the traveler UI
{const h=await host();const u=await h.s.listen();const H={Authorization:'Bearer '+h.s.accounts[0].token,'Content-Type':'application/json'};const id='33333333-3333-4333-8333-333333333333';
 await fetch(u+'/itineraries/jobs',{method:'POST',headers:H,body:JSON.stringify(h.input)});let j;for(let i=0;i<60;i++){j=await (await fetch(u+'/itineraries/jobs/'+id,{headers:H})).json();if(j.status!=='running')break;await new Promise(r=>setTimeout(r,100))}
 const d=await (await fetch(u+'/itineraries/'+id,{headers:H})).json();
 globalThis.saveVia=null;const web=async(s,build,act)=>{const up=s.up;const L0=[];const server=createServer(async(q,r)=>{r.setHeader('Connection','close');const ch=[];for await(const c of q)ch.push(c);const x=await fetch(up+q.url,{method:q.method,headers:{Authorization:q.headers.authorization??'','Content-Type':'application/json'},...(ch.length?{body:Buffer.concat(ch)}:{})});const t=await x.text();L0.push(q.method+' '+x.status);r.writeHead(x.status,{'Content-Type':'application/json'});r.end(t)});
  const base=await startFlexiblePilotStaticWeb({server},'/tmp/t603/'+build);const c=await b.newContext({viewport:{width:390,height:900},timezoneId:'Asia/Riyadh'}),pg=await c.newPage();pg.setDefaultTimeout(9000);await pg.exposeBinding('takeTravelerSession',()=>s.accounts[0].token);await pg.goto(base+'/');await pg.waitForTimeout(2000);try{await act(pg,L0)}catch(e){console.log('FAIL',e.message.slice(0,200),esc(await pg.locator('body').innerText()).replace(/\n/g,' | ').slice(0,400))}await c.close();server.close();server.closeAllConnections()};
 await web({up:u,accounts:h.s.accounts},'out-re',async pg=>{await pg.getByText(/رحلاتي/).last().click();await pg.getByText(/استرجع/).first().click();await pg.getByText('احفظ الرحلة',{exact:true}).waitFor();await pg.getByRole('checkbox').last().click();await pg.getByText('احفظ الرحلة',{exact:true}).click();await pg.waitForTimeout(2500)});
 console.log('EXPIRED UI saved trips',h.s.inspectOwner(h.s.accounts[0].id).trips);await h.s.close();h.receipt(Date.now()-3600000,Date.now()-10);const s4=h.make(),u4=await s4.listen();
 await web({up:u4,accounts:s4.accounts},'out-re',async(pg,L0)=>{const t=esc(await pg.locator('body').innerText());await pg.screenshot({path:'/tmp/t603/proof/live/expired-01-trips.png'});await pg.getByText('افتح البرنامج',{exact:true}).first().click();await pg.getByRole('tab',{name:/اليوم 2/}).first().click();await pg.getByText(FIX).first().waitFor();const t2=esc(await pg.locator('body').innerText());await pg.screenshot({path:'/tmp/t603/proof/live/expired-02-day.png'});console.log('  read-only banner',/قراءة فقط/.test(t),'| edit/suggest buttons',/معاينة وقت آخر|اقترح|رحلة جديدة/.test(t+t2),'| fixed',/15:00 ?– ?16:00/.test(t2),'| non-GET',L0.filter(x=>!x.startsWith('GET')).length,'| calls',h.sent.length)});await s4.close();await h.close()}
// expired without claim or result; tampered claim
{const h=await host();await h.s.close();h.receipt(Date.now()-3600000,Date.now()-10);try{h.make();console.log('FAIL opened expired unused')}catch(e){console.log('EXPIRED unused receipt refused',e.code)}await h.close()}
{const h=await host();const u=await h.s.listen();const H={Authorization:'Bearer '+h.s.accounts[0].token,'Content-Type':'application/json'};await fetch(u+'/itineraries/jobs',{method:'POST',headers:H,body:JSON.stringify(h.input)});await new Promise(r=>setTimeout(r,1500));await h.s.close();h.receipt(Date.now()-3600000,Date.now()-10);const f=h.env.RIHLA_REFERENCE_PILOT_DIR+'/'+CALIBRATION_RUN+'.claim.json';const c=JSON.parse(readFileSync(f));writeFileSync(f,JSON.stringify({...c,approvalRef:'other'}));try{h.make();console.log('FAIL opened tampered claim')}catch(e){console.log('EXPIRED mismatched claim refused',e.code)}await h.close()}
// real launcher binding: reload
{const {openLocalWeb,bindSession}=await import(R+'mobile/scripts/launch-traveler-calibration.mjs');const h=await host();const w=await openLocalWeb(h.s,'/tmp/t603/out-re');const c=await b.newContext({viewport:{width:390,height:900}}),pg=await c.newPage();await bindSession(pg,w.base,h.s);await pg.goto(w.base+'/');await pg.waitForTimeout(2500);const a=/إلى أين/.test(await pg.locator('body').innerText())||await pg.getByLabel('إلى أين؟').count()>0;await pg.reload();await pg.waitForTimeout(2500);console.log('LAUNCHER first load ok',a,'| after F5:',esc(await pg.locator('body').innerText()).replace(/\n/g,' | ').slice(0,200));await pg.screenshot({path:'/tmp/t603/proof/live/launcher-after-reload.png'});await c.close();w.server.close();w.server.closeAllConnections();await h.close()}
await b.close();writeFileSync('/tmp/t603/proof/live/requests.json',JSON.stringify(records,null,1));
console.log('external attempts',external);
