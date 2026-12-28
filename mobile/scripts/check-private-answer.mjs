// Stop the original host first. Local only, never upload the screenshots.
// RIHLA_GENERAL_OWNER_ID and CHROME_BIN must be set. Arguments: store requestId archiveSha256.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {enterTravelerWeb,startGeneralOperator} from './general-browser.mjs';
import {exportGeneralOperatorWeb,restrictDesktopEnvironment} from '../../scripts/research-general-operator-web.mjs';
import {canSave,noNewConflicts} from '../ui/traveler-answer.cjs';

import {checkDay,checkSummary,journeyStatus} from './private-answer-cards.mjs';

const open='افتح البرنامج';
const schedule=trip=>trip.view.days.map(day=>day.schedule);
function candidate(trip){
 for(const choice of trip.choices){
  const index=schedule(trip).findIndex(day=>day.some(e=>e.id===choice.id));
  assert.ok(index>=0);
  const day=schedule(trip)[index],entry=day.find(e=>e.id===choice.id);
  if(day.filter(e=>e.title===entry.title).length===1)
   return {index,label:'غيّر وقت '+entry.title+' إلى '+choice.start,choice};
 }
}
function verifyChange(before,after,choice){
 assert.equal(after.revision,before.revision+1);
 assert.ok(noNewConflicts(before.review.conflicts,after.review.conflicts));
 const expected=structuredClone(schedule(before));
 const entry=expected.flat().find(e=>e.id===choice.id);
 const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
 const end=choice.proposedStart+minutes(entry.end)-minutes(entry.start);
 entry.start=choice.start;
 entry.end=String(Math.floor(end/60)).padStart(2,'0')+':'+String(end%60).padStart(2,'0');
 assert.deepEqual(schedule(after),expected);
}
async function session(ctx,settings,stages,exercise,dropRead=false){
 const {browser,site,viewport,lost,report,evidence}=ctx;
 const dropStages=lost?stages:[];
 const web=await startGeneralOperator(site,settings,{dropStages});
 let page;
 try{
  page=await browser.newPage({viewport,serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const writes=[];
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==web.base)return route.abort();
   if(dropRead&&request.method()==='GET'&&url.pathname==='/itineraries/'+settings.requestId&&!report.readLost){
    const response=await route.fetch({maxRedirects:0});
    report.readLost=response.ok();
    await response.dispose();
    return route.abort();
   }
   if(request.method()==='POST'&&url.pathname!=='/general/sessions'){
    const stage=url.pathname.endsWith('/reference-visit-edit/approve')?'edit':'save';
    if(!/^\/(itineraries\/[^/]+|trips\/[^/]+\/reference-visit-edit)\/approve$/.test(url.pathname)||!stages.includes(stage)||writes.includes(stage)){
     report.rejected++;
     return route.abort();
    }
    writes.push(stage);
   }
   return route.continue();
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const click=async name=>{await button(name).click();report.interactions++};
  const shot=async label=>{
   if(evidence)await page.screenshot({fullPage:true,path:join(evidence,label+'.png')});
  };
  const started=performance.now();
  await enterTravelerWeb(page,web);
  const program=page.getByTestId('traveler-program');
  await exercise({started,page,button,click,shot,program});
  assert.deepEqual(writes,stages);
  assert.deepEqual(web.dropped(),dropStages);
  assert.equal(report.rejected,0);
  report.losses.push(...web.dropped());
 }finally{
  try{await page?.close()}finally{await web.close()}
 }
}
async function inspect(ui,view,prefix){
 const {program,page,click,shot}=ui;
 await program.waitFor();
 const counts=await checkSummary(program,view);
 await shot(prefix);
 for(const [index,day] of view.days.entries()){
  await click('عرض اليوم '+(index+1));
  const verified=await checkDay(program,day);
  counts.entrySources+=verified.entrySources;
  counts.ideaSources+=verified.ideaSources;
  counts.optionalIdeas+=verified.optionalIdeas;
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await shot(prefix+'-day-'+(index+1));
  await click('ملخص الأيام');
 }
 return counts;
}
async function replay(ctx,settings){
 const {report,digest,requestId}=ctx;
 const api=settings.access.forOwner(settings.owner);
 const draft=api.result(requestId).travelerAnswer;
 const current=()=>api.trips.list()[0];
 report.previouslySaved=!!current();
 if(!report.previouslySaved){
  if(ctx.lost){
   await session(ctx,settings,[],async ui=>{
    await ui.page.getByText(/تعذر التحقق من النسخة/).waitFor();
    assert.ok(report.readLost&&!current());
    await ui.shot('lost-read');
   },true);
   settings.reopen();
  }
  const allowed=canSave(draft);
  await session(ctx,settings,allowed?['save']:[],async ui=>{
   await ui.program.waitFor();
   report.tableMs=Math.round(performance.now()-ui.started);
   report.cards.draft=await inspect(ui,draft.view,'draft');
   if(!allowed){
    assert.equal(await ui.button('احفظ في رحلاتي').count(),0);
    report.blocked=true;
    return;
   }
   await ui.click('احفظ في رحلاتي');
   await ui.page.getByText('مسودة محفوظة',{exact:true}).waitFor();
   assert.deepEqual(current().view,draft.view);
   await ui.shot('saved');
   report.saved=true;
  });
  if(report.blocked)return report;
  settings.reopen();
 }
 const before=current();
 assert.equal(before.archiveSha256,digest);
 report.existingConflicts=before.review.conflicts.length;
 const target=candidate(before);
 await session(ctx,settings,target?['edit']:[],async ui=>{
  await ui.button(open).waitFor();
  const start=performance.now();
  await ui.click(open);
  await ui.program.waitFor();
  report.openMs=Math.round(performance.now()-start);
  report.cards.opened=await inspect(ui,before.view,'opened');
  if(!target)return;
  await ui.click('عرض اليوم '+(target.index+1));
  await ui.click(target.label);
  await ui.button(target.label).waitFor({state:'detached'});
  verifyChange(before,current(),target.choice);
  await ui.shot('edited');
  report.edited=true;
 });
 const final=current();
 report.remainingConflicts=final.review.conflicts.length;
 settings.reopen();
 await session(ctx,settings,[],async ui=>{
  await ui.click(open);
  report.cards.reopened=await inspect(ui,final.view,'reopened');
  assert.deepEqual(current(),final);
  report.reopened=true;
 });
 return report;
}
export async function checkArchive(options){
 const {withNativeTravelerArchiveCopy}=await import('../../scripts/research-general-traveler-answer-replay.mjs');
 const {store,owner,requestId,digest,testOnly=false}=options;
 const report={cards:{},interactions:0,rejected:0,saved:false,edited:false,reopened:false,losses:[]};
 const result=await withNativeTravelerArchiveCopy(store,owner,requestId,digest,settings=>replay({...options,report},settings),{testOnly});
 return {...result,integrityStatus:result.status,status:journeyStatus(result.proof)};
}
async function main(){
 process.umask(0o077);
 const {RIHLA_GENERAL_OWNER_ID:owner,CHROME_BIN:executablePath}=process.env;
 const [store,requestId,digest]=process.argv.slice(2);
 restrictDesktopEnvironment(process.env);
 assert.ok(owner&&executablePath&&digest&&process.argv.length===5);
 const root=mkdtempSync(join(tmpdir(),'rihla-private-'));
 let browser;
 try{
  const site=join(root,'site');
  exportGeneralOperatorWeb(site);
  browser=await chromium.launch({executablePath,headless:true});
  const evidenceRoot=mkdtempSync(join(homedir(),'RIHLA-Chrome-'));
  for(const lost of [false,true]){
   const evidence=mkdtempSync(join(evidenceRoot,lost?'loss-':'normal-'));
   const result=await checkArchive({browser,site,store,owner,requestId,digest,lost,evidence,viewport:{width:360,height:800}});
   console.log(JSON.stringify({lost,...result}));
   if(result.status!=='passed')process.exitCode=1;
  }
 }finally{
  try{await browser?.close()}finally{rmSync(root,{recursive:true,force:true})}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 await main().catch(()=>{console.error('PRIVATE_CHROME_REPLAY_FAILED');process.exitCode=1});
}
