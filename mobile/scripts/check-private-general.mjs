// Run locally only. Never upload the output directory or use a provider key.
import assert from 'node:assert/strict';
import {DatabaseSync,backup} from 'node:sqlite';
import {chmodSync,copyFileSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {chromium} from 'playwright-core';
import {readGeneralOperatorStore} from '../../scripts/research-general-operator-readback.mjs';
import {exportGeneralOperatorWeb,restrictDesktopEnvironment} from '../../scripts/research-general-operator-web.mjs';
import {openGeneralOperatorAccess} from '../../server/reference-general-operator-access.mjs';
import {enterTravelerWeb,startGeneralOperator} from './general-browser.mjs';
import {openSavedModel,waitForDraft,checkPromotion,expectedDrops} from './replay-decision.mjs';
import {previewRecordedVisit} from './recorded-visit.mjs';
import {clock,fullDate} from '../ui/format.cjs';
import {journeyRows,legWindow} from '../ui/whole-journey.cjs';

const {RIHLA_GENERAL_STORE:store,RIHLA_GENERAL_OWNER_ID:owner,RIHLA_PLAN_MODEL:model,CHROME_BIN:executablePath}=process.env;
// With explicit labels an unrelated missing or blocked trip must not prevent replay.
const supported=['CAL-09','CAL-10','CAL-11','CAL-12','CAL-14','CAL-15','CAL-16','CAL-17','CAL-18','CAL-19','CAL-20'];
// Free requests have no fixture label. A local alias requires an exact
// archived response digest, never a guess from city or execution order.
const args=process.argv.length===2?supported.slice(0,4):process.argv.slice(2);
const labels=args.map(value=>value.split('=')[0]);
const lookup='استرجع الطلب السابق دون بحث جديد';
const database='general-operator.sqlite';
const normalize=s=>s.replace(/[\s\u200e\u200f]+/g,' ').trim();

function originals(){
 const claims=readGeneralOperatorStore(store,owner).claims;
 const selected=args.map(value=>{
  const [label,digest]=value.split('=');
  if(digest!==undefined)assert.ok(value===label+'='+digest&&/^[a-f0-9]{64}$/.test(digest));
  const rows=claims.filter(c=>digest?c.original?.sha256===digest:c.case===label);
  assert.equal(rows.length,1);
  const row=rows[0];
  assert.ok(row.original?.sha256&&row.review&&(row.case===label||row.case===null));
  return {...row,case:label,localAlias:row.case===null};
 });
 assert.equal(new Set(selected.map(row=>row.requestId)).size,selected.length);
 return selected;
}
async function snapshot(dir,row){
 const file=join(dir,database);
 const db=new DatabaseSync(join(store,database),{readOnly:true});
 try{await backup(db,file)}finally{db.close()}
 chmodSync(file,0o600);
 // Reset only the trip view in this disposable SQLite backup. Never touch the claim.
 assert.notEqual(realpathSync(file),realpathSync(join(store,database)));
 const scratch=new DatabaseSync(file);
 // Listing validates every saved trip against its archive. This single-archive
 // backup must not expose other trips or need their private response files.
 try{scratch.prepare('DELETE FROM owned_trips WHERE owner_id=?').run(owner)}
 finally{scratch.close()}
 const archive='general-operator-response-single_live_general_request-'+row.receiptId+'.json';
 copyFileSync(join(store,archive),join(dir,archive));
 chmodSync(join(dir,archive),0o600);
 const copy=readGeneralOperatorStore(dir,owner,{requestIds:[row.requestId]});
 assert.deepEqual(copy.claims[0].original,row.original);
}
function controls(page){
 const button=name=>page.getByRole('button',{name,exact:typeof name==='string'});
 return {button,click:name=>button(name).click(),
  selectDay:n=>page.getByRole('tab',{name:new RegExp('^اليوم '+n+' ')}).click()};
}
async function capture(page,out,step,target){
 if(target)await target.scrollIntoViewIfNeeded();
 await page.screenshot({path:join(out,step+'.png'),animations:'disabled'});
}
function originalSources(claims,response){
 const urls=new Set();
 function collect(values){
  for(const entry of values??[]){
   if(!URL.canParse(entry.url))continue;
   const u=new URL(entry.url);
   if(u.protocol==='https:'&&!u.username&&!u.password)urls.add(u.href);
  }
 }
 JSON.stringify(claims,(key,value)=>{
  if(key==='citations')collect(value);
  return value;
 });
 for(const item of response.output??[]){
  if(item.type==='web_search_call')collect(item.action?.sources);
  if(item.type==='message')for(const part of item.content??[])collect(part.annotations?.filter(a=>a.type==='url_citation'));
 }
 return urls;
}
function checkAppointments(days,input){
 const fixed=days.flatMap(day=>day.visits.filter(v=>v.kind==='protected')
  .map(v=>({date:day.date,start:v.start,duration:v.durationMinutes,title:v.title,place:v.place.name})));
 assert.deepEqual(fixed,input.fixedAppointments??[]);
}
async function inspectFixed(page,out,tag,day){
 for(const [i,v] of day.visits.entries()){
  if(v.kind!=='protected')continue;
  const card=page.getByTestId('schedule-visit').filter({visible:true}).nth(i);
  const text=await card.innerText();
  assert.ok(text.includes(clock(v.start))&&text.includes(clock(v.start+v.durationMinutes)));
  await capture(page,out,tag+'-fixed-'+i,card);
 }
}
async function inspectGaps(page,out,step,j,report){
 const dates=new Set(j.referencePlan.days.map(d=>d.date));
 const gaps=[];
 for(let t=Date.parse(j.startDate);t<=Date.parse(j.endDate);t+=86400000){
  const date=new Date(t).toISOString().slice(0,10);
  if(dates.has(date))continue;
  gaps.push(date);
  const notice=page.getByText(/البرنامج غير مكتمل/).filter({visible:true}).first();
  assert.ok((await notice.innerText()).includes(fullDate(date)));
  await capture(page,out,step+'-gap-'+gaps.length,notice);
 }
 report.incompleteDates=gaps.length;
}
function matchesRoute(journey,{claims,response,context},report){
 checkAppointments(claims.days,context.input);
 checkAppointments(journey.referencePlan.days,context.input);
 assert.deepEqual(journey.pendingTravelDates,claims.journey.pendingTravelDates);
 assert.deepEqual(journey.referencePlan.days.map(d=>d.date),claims.days.map(d=>d.date));
 const visible=new Set(journey.modelDetails.flatMap(d=>d.entries.flatMap(e=>e.sources)));
 const expected=originalSources(claims,response);
 report.originalSources=expected.size;
 report.omittedSources=[...expected].filter(url=>!visible.has(url)).length;
 const timing=({id,mode,departAt,arriveAt,durationMinutes,note})=>({id,mode,departAt,arriveAt,durationMinutes,note});
 for(const [i,day] of claims.days.entries()){
  const actual=journey.referencePlan.days[i];
  assert.equal(actual.id,day.id);
  assert.deepEqual(actual.legs.map(leg=>timing(leg)),day.legs.map(leg=>timing(leg)));
  assert.deepEqual(actual.visits.map(v=>v.id),day.visits.map(v=>v.id));
 }
 for(const key of ['lodging','intercity','outbound','return']){
  const strip=value=>JSON.parse(JSON.stringify(value,(k,v)=>k==='citations'?[]:v));
  assert.deepEqual(strip(journey[key]),strip(claims.journey[key]));
 }
 assert.equal(journey.referencePlan.days.length,claims.days.length);
}
// Compare each schedule row, not a matching string elsewhere in the page.
async function inspectTransfers(page,out,tag,day){
 const rendered=page.getByTestId('schedule-leg').filter({visible:true});
 const texts=await rendered.allInnerTexts();
 const mismatches=[];
 for(const [i,leg] of day.legs.entries()){
  const row=normalize(texts[i]??'');
  const window=normalize(legWindow(leg,day));
  const modeMissing=leg.mode===null&&!row.includes('وسيلة التنقل غير محددة');
  const durationMissing=leg.durationMinutes===null&&!row.includes('المدة غير محددة');
  const windowMissing=!row.includes(window);
  if(modeMissing||durationMissing||windowMissing)mismatches.push({position:i+1,modeMissing,durationMissing,windowMissing});
  if(texts[i]&&(leg.mode===null||windowMissing||leg.status==='unverified')){
   await capture(page,out,tag+'-leg-'+(i+1),rendered.nth(i));
  }
 }
 return {rendered:texts.length,mismatches,unknownModes:day.legs.filter(l=>l.mode===null).length};
}
async function inspectDays(page,out,step,j,report){
 const {selectDay}=controls(page);
 const days=j.referencePlan.days;
 for(const [index,day] of days.entries()){
  if(days.length>1)await selectDay(index+1);
  const rows=journeyRows(j,day.id,{timeline:true});
  const entries=j.modelDetails.find(d=>d.dayId===day.id)?.entries??[];
  const urls=new Set(entries.flatMap(e=>e.sources));
  const options=j.lodging.filter(g=>g.nights.includes(day.date)).flatMap(g=>g.options.map(o=>o.name));
  const text=normalize(await page.locator('body').innerText());
  const transfers=day.legs.map(leg=>legWindow(leg,day)).filter(Boolean);
  const lines=[...transfers,...rows.flatMap(r=>[r.title,...r.lines]),...options,...entries.flatMap(e=>e.lines),...urls];
  const missing=lines.filter(line=>!text.includes(normalize(line)));
  const tag=step+'-day-'+(index+1);
  if(index===0)await inspectGaps(page,out,step,j,report);
  await inspectFixed(page,out,tag,day);
  const check=await inspectTransfers(page,out,tag,day);
  report.days.push({tag,...check,options:options.length,legs:day.legs.length,sources:urls.size,missing:missing.length});
  await capture(page,out,tag,page.getByText('إجمالي تكلفة الرحلة غير محسوم',{exact:true}).first());
  for(const [i,line] of [...new Set([...options,...rows.filter(r=>/الذهاب|العودة|^من |بلا جدول|لم يرد جدول/.test(r.title)).map(r=>r.title),...Array.from(urls).slice(0,1)])].entries()){
   const match=page.getByText(line,{exact:false}).first();
   if(await match.count())await capture(page,out,tag+'-detail-'+i,match);
  }
 }
}
async function guard(page,web,report){
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!==web.base){report.externalBlocked++;return route.abort()}
  if(/^\/general\/(run|preview|finalize)$/.test(url.pathname)){report.forbidden++;return route.abort()}
  return route.continue();
 });
 await page.addInitScript(()=>{
  let clicks=0;
  document.addEventListener('click',e=>{
   if(e.isTrusted&&e.target.closest('button,[role="button"],[role="radio"],[role="tab"],[role="checkbox"]'))clicks++;
  },true);
  window.countControls=()=>clicks;
 });
}
async function run(browser,site,settings,out,row,lost,report){
 const stages=lost?['save','edit']:[];
 let web=await startGeneralOperator(site,settings,{dropStages:stages});
 const page=await browser.newPage({serviceWorkers:'block',viewport:lost?{width:390,height:844}:{width:1360,height:960}});
 page.setDefaultTimeout(12000);
 const {click,button}=controls(page);
 const read=path=>page.waitForResponse(r=>r.url().endsWith(path)&&r.ok()).then(r=>r.json());
 const shot=(name,target)=>capture(page,out,name,target);
 const count=()=>page.evaluate(()=>window.countControls());
 try{
  report.viewport=page.viewportSize();
  await guard(page,web,report);
  await enterTravelerWeb(page,web);
  await button(lookup).waitFor();
  assert.equal(await button('اقترح البرنامج').count(),0);
  await shot('01-recovery',button(lookup));
  report.stage='read';
  const url='/itineraries/'+row.requestId;
  const started=performance.now();
  let evidenceMs=0;
  if(lost){
   await page.route(web.base+url,async route=>{
    const res=await route.fetch({maxRedirects:0});
    assert.ok(res.ok());
    await route.abort();
   },{times:1});
   await click(lookup);
   await page.getByText(/تعذر التحقق من النتيجة/).waitFor();
   report.readLost=true;
   const captureStart=performance.now();
   await shot('02-lost',button(lookup));
   evidenceMs=performance.now()-captureStart;
  }
  const t=performance.now();
  const [draft]=await Promise.all([read(url),click(lookup)]);
  const table=page.getByTestId('traveler-program');
  await table.waitFor();
  await table.scrollIntoViewIfNeeded();
  report.tableMs=Math.round(performance.now()-t);
  report.withLossMs=Math.round(performance.now()-started-evidenceMs);
  report.throughTable=await count();
  await shot('03-table');
  const api=settings.access.forOwner(owner);
  const raw=api.result(row.requestId);
  matchesRoute(draft.journey,raw,report);
  report.stage='details';
  await inspectDays(page,out,'04',draft.journey,report);
  report.reviewInteractions=(await count())-report.throughTable;
  report.stage='save';
  report.canSaveDraft=draft.canSaveDraft??draft.canApprove;
  report.canApprove=draft.canApprove;
  report.blockers=draft.decision?.blockers.map(b=>b.code);
  assert.ok(report.canSaveDraft);
  await page.getByRole('checkbox').click();
  await click(/احفظ/);
  await button('رجوع إلى رحلاتي').waitFor();
  await shot('05-saved',button('رجوع إلى رحلاتي'));
  await click('رجوع إلى رحلاتي');
  await button('افتح البرنامج').waitFor();
  if(report.incompleteDates)await page.getByText(/البرنامج غير مكتمل/).waitFor();
  await shot('06-list',button('افتح البرنامج'));
  report.stage='open';
  const [before]=await Promise.all([read('/model'),click('افتح البرنامج')]);
  assert.deepEqual(before.journey,draft.journey);
  assert.equal(before.requestId,row.requestId);
  if(draft.decision){
   assert.equal(before.decision.stage,'draft');
   assert.equal(before.decision.canApprove,draft.canApprove);
   await waitForDraft(page,button,draft.canApprove);
  }
  const reviewStart=await count();
  await inspectDays(page,out,'07',before.journey,report);
  report.reviewInteractions+=(await count())-reviewStart;
  report.stage='preview';
  const after=await editOrKeep(page,before,report,read,shot);
  report.fixed=before.journey.referencePlan.days.flatMap(d=>d.visits).filter(v=>v.kind==='protected').length;
  report.interactions=await count();
  report.flowInteractions=report.interactions-report.reviewInteractions;
  assert.deepEqual(web.dropped(),expectedDrops(lost,report.edit==='saved'));
  report.drops=web.dropped();
  report.stage='reopen';
  await web.close();
  web=await startGeneralOperator(site,settings);
  await page.unrouteAll({behavior:'wait'});
  await guard(page,web,report);
  await enterTravelerWeb(page,web);
  const [again]=await Promise.all([read('/model'),click('افتح البرنامج')]);
  assert.deepEqual(again,after);
  checkAppointments(again.journey.referencePlan.days,raw.context.input);
  assert.deepEqual(api.result(row.requestId).response,raw.response);
  assert.equal(api.recover(row.requestId).receipt.receiptId,row.receiptId);
  await page.getByText('إجمالي تكلفة الرحلة غير محسوم',{exact:true}).first().waitFor();
  await shot('10-reopened');
  report.reopenInteractions=await count();
  await inspectGaps(page,out,'10',again.journey,report);
  assert.equal(report.forbidden,0);
  assert.equal(report.omittedSources,0);
  assert.ok(report.days.every(d=>d.missing===0&&d.rendered===d.legs&&d.mismatches.length===0));
  report.stage='approval';
  const approved=await confirmDecision(page,again,report,shot,read);
  report.finalInteractions=report.interactions+await count();
  if(approved){
   report.stage='approval-reopen';
   await web.close();
   web=await startGeneralOperator(site,settings);
   await page.unrouteAll({behavior:'wait'});
   await guard(page,web,report);
   await enterTravelerWeb(page,web);
   const persisted=await openSavedModel(read,click);
   assert.deepEqual(persisted,approved);
   const notice=page.getByText(/اعتمدت البرنامج للتخطيط فقط/);
   await notice.waitFor();
   assert.equal(await button('اعتمد البرنامج للتخطيط').count(),0);
   await shot('12-approved-reopened',notice);
   report.approvalReopened=persisted.revision;
   report.finalInteractions+=await count();
  }
  assert.equal(report.forbidden,0);
  assert.deepEqual(api.result(row.requestId).response,raw.response);
  assert.equal(api.recover(row.requestId).receipt.receiptId,row.receiptId);
  report.stage='passed';
 }catch(error){
  await shot('failure').catch(()=>{});
  throw error;
 }finally{await page.close();await web.close()}
}

async function editOrKeep(page,before,report,read,shot){
  const {button,click}=controls(page);
  const change=await previewRecordedVisit(page,before.journey,controls(page),{allowUnavailable:before.decision?.canApprove===false});
  if(!change){
   report.edit='unavailable';
   await shot('08-no-eligible-preview');
   return before;
  }
  await shot('08-preview',button('حفظ التعديل'));
  report.stage='edit';
  const [after]=await Promise.all([read('/model'),click('حفظ التعديل')]);
  const saved=page.getByText('حُفظ وقت الزيارة في «رحلاتي».',{exact:true});
  await saved.waitFor();
  await shot('09-edited',saved);
  const expected=structuredClone(before);
  expected.revision++;
  const visits=expected.journey.referencePlan.days.flatMap(d=>d.visits);
  const v=visits.find(item=>item.id===change.id);
  assert.equal(v.kind,'place');
  assert.equal(v.protectedActivityId,null);
  assert.notEqual(v.start,change.start);
  v.start=change.start;
  assert.deepEqual(after,expected);
  report.edit='saved';
  return after;
}

async function confirmDecision(page,model,report,shot,read){
 await waitForDraft(page,controls(page).button,model.decision.canApprove);
 const approve=controls(page).button('اعتمد البرنامج للتخطيط');
 if(!model.decision.canApprove){
  assert.equal(await approve.count(),0);
  await shot('11-blocked',page.getByText(/مسودة محفوظة تحتاج/));
  report.approval='blocked';
  return;
 }
 const [approved]=await Promise.all([read('/model'),approve.click()]);
 checkPromotion(model,approved);
 const notice=page.getByText(/اعتمدت البرنامج للتخطيط فقط/);
 await notice.waitFor();
 await shot('11-approved',notice);
 report.approval='conditional';
 return approved;
}
async function exercise(browser,site,root,evidence,row,lost){
 const dir=mkdtempSync(join(root,'ledger-'));
 const out=mkdtempSync(join(evidence,row.case+(lost?'-lost-':'-normal-')));
 const report={label:row.case,lost,stage:'snapshot',forbidden:0,externalBlocked:0,days:[]};
 let access;
 try{
  await snapshot(dir,row);
  access=openGeneralOperatorAccess(dir,{liveEnabled:true,recoveryOnly:true,reopen:true,model,env:{}});
  assert.equal(access.forOwner(owner).recover(row.requestId).receipt.receiptId,row.receiptId);
  report.stage='launch';
  await run(browser,site,{access,owner,requestId:row.requestId,recoveryOnly:true},out,row,lost,report);
 }catch(error){
  report.failure=({TimeoutError:'timeout',AssertionError:'mismatch'})[error.name]??'unavailable';
  process.exitCode=1;
 }finally{
  access?.close();
  rmSync(dir,{recursive:true,force:true});
  writeFileSync(join(out,'steps.json'),JSON.stringify({...report,localAlias:row.localAlias,sha256:row.original.sha256},null,2));
  console.log(JSON.stringify(report));
 }
}
async function main(){
 process.umask(0o077);
 restrictDesktopEnvironment(process.env);
 assert.ok(store&&model&&owner&&executablePath);
 assert.ok(labels.every(label=>supported.includes(label))&&new Set(labels).size===labels.length);
 const rows=originals();
 const evidence=mkdtempSync(join(homedir(),'RIHLA-Chrome-'));
 const root=mkdtempSync(join(realpathSync(tmpdir()),'rihla-private-'));
 let browser;
 try{
  const site=join(root,'site');
  exportGeneralOperatorWeb(site);
  browser=await chromium.launch({executablePath,headless:true});
  for(const row of rows)for(const lost of [false,true])await exercise(browser,site,root,evidence,row,lost);
  assert.deepEqual(originals(),rows);
  console.log('Original receipts and response hashes unchanged. Private images in ~/'+evidence.split('/').at(-1));
 }finally{
  try{await browser?.close()}finally{rmSync(root,{recursive:true,force:true})}
 }
}
try{await main()}catch{
 console.error('Private Chrome check incomplete. Check Node 22, Chrome, owner, model, archive and installed web dependencies.');
 process.exitCode=1;
}
