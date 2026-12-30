// Stop the original host first. Local only, never upload the screenshots.
// RIHLA_GENERAL_OWNER_ID and CHROME_BIN must be set. Arguments: store requestId archiveSha256 or --all store.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {tripsForRequest} from './general-owner.mjs';
import {enterTravelerWeb,startGeneralOperator} from './general-browser.mjs';
import {exportGeneralOperatorWeb,restrictDesktopEnvironment} from '../../scripts/research-general-operator-web.mjs';
import {timeChangeLabel} from '../ui/answer-copy.cjs';
import {canSave,noNewConflicts} from '../ui/traveler-answer.cjs';

import {allowedWrite,changeActivity,structuralTarget,verifyActivity} from './private-activity-check.mjs';
import {runArchiveChecks,viewports} from './private-archive-batch.mjs';
import {checkDay,checkSummary,journeyStatus} from './private-answer-cards.mjs';

const open='افتح البرنامج';
const schedule=trip=>trip.view.days.map(day=>day.schedule);
function candidate(trip){
 for(const choice of trip.choices){
  const index=schedule(trip).findIndex(day=>day.some(e=>e.id===choice.id));
  assert.ok(index>=0);
  const day=schedule(trip)[index],entry=day.find(e=>e.id===choice.id);
  const label=timeChangeLabel(entry.title,choice.start);
  if(day.filter(e=>timeChangeLabel(e.title,choice.start)===label).length===1)
   return {index,label,choice};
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
async function session(ctx,settings,stages,exercise,readPath=''){
 const {browser,site,viewport,lost,report,evidence}=ctx;
 const dropStages=lost?stages.filter(s=>s!=='preview'):[];
 let reads=0;
 const web=await startGeneralOperator(site,settings,{dropStages});
 let page;
 try{
  page=await browser.newPage({viewport,serviceWorkers:'block'});
  page.setDefaultTimeout(12000);
  const writes=[];
  await page.route('**/*',async route=>{
   const request=route.request(),url=new URL(request.url());
   if(url.origin!==web.base)return route.abort();
   const reading=lost&&request.method()==='GET'&&url.pathname===readPath;
   if(reading)reads++;
   if(reading&&reads===1){
    const response=await route.fetch({maxRedirects:0});
    assert.ok(response.ok());
    await response.dispose();
    return route.abort();
   }
   if(request.method()==='POST'&&url.pathname!=='/general/sessions'){
    const stage=allowedWrite(url.pathname,request,ctx.target);
    if(!stage||stage!==stages[writes.length]){
     report.rejected++;
     return route.abort();
    }
    writes.push(stage);
   }
   return route.continue();
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const click=async(name,scope=page)=>{await scope.getByRole('button',{name,exact:true}).click();report.interactions++};
  const inspectClick=async name=>{await click(name);report.inspectionClicks++};
  let captureMs=0;
  const shot=async label=>{
   if(!evidence)return;
   const start=performance.now();
   await page.screenshot({fullPage:true,path:join(evidence,label+'.png')});
   captureMs+=performance.now()-start;
  };
  const clock=()=>performance.now()-captureMs;
  const started=clock();
  await enterTravelerWeb(page,web);
  const program=page.getByTestId('traveler-program');
  const recover=async label=>{
   if(!lost||!readPath)return;
   await button('استرجع البرنامج').waitFor();
   assert.equal(await button('احفظ في رحلاتي').count(),0);
   assert.equal(writes.length,0);
   await shot('lost-'+label);
   const start=performance.now();
   await click('استرجع البرنامج');
   await program.waitFor();
   assert.equal(reads,2);
   assert.equal(writes.length,0);
   report.recoveryMs[label]=Math.round(performance.now()-start);
   report.readLost=true;
  };
  await exercise({started,clock,page,button,click,inspectClick,shot,program,recover});
  assert.deepEqual(writes,stages);
  assert.deepEqual(web.dropped(),dropStages);
  assert.equal(report.rejected,0);
  report.losses.push(...web.dropped());
 }finally{
  try{await page?.close()}finally{await web.close()}
 }
}
async function inspect(ui,view,prefix){
 const {program,page,inspectClick,shot}=ui;
 await program.waitFor();
 const counts=await checkSummary(program,view);
 await shot(prefix);
 for(const [index,day] of view.days.entries()){
  await inspectClick('عرض اليوم '+(index+1));
  const verified=await checkDay(program,day);
  counts.entrySources+=verified.entrySources;
  counts.ideaSources+=verified.ideaSources;
  counts.optionalIdeas+=verified.optionalIdeas;
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await shot(prefix+'-day-'+(index+1));
  await inspectClick('ملخص الأيام');
 }
 return counts;
}
async function replay(ctx,settings){
 const {report,digest,requestId}=ctx;
 const api=settings.access.forOwner(settings.owner);
 const draft=api.result(requestId).travelerAnswer;
 const current=()=>tripsForRequest(api.trips,requestId)[0];
 report.previouslySaved=!!current();
 if(!report.previouslySaved){
  const allowed=canSave(draft);
  await session(ctx,settings,allowed?['save']:[],async ui=>{
   await ui.recover('read');
   assert.ok(!current());
   await ui.program.waitFor();
   report.tableMs=Math.round(ui.clock()-ui.started);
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
  },'/itineraries/'+requestId);
  if(report.blocked)return report;
  settings.reopen();
 }
 const before=current();
 assert.equal(before.archiveSha256,digest);
 report.existingConflicts=before.review.conflicts.length;
 const target=candidate(before)??structuralTarget(before,api.trips);
 if(!target&&before.choices.length===0&&before.activityChoices?.length===0)report.editReason='no_candidate';
 const stages=target?['edit']:[];
 if(target?.command)stages.splice(0,1,'preview',target.command.kind);
 await session({...ctx,target},settings,stages,async ui=>{
  await ui.button(open).waitFor();
  const start=ui.clock();
  await ui.click(open);
  await ui.recover('open');
  await ui.program.waitFor();
  report.openMs=Math.round(ui.clock()-start);
  report.cards.opened=await inspect(ui,before.view,'opened');
  if(!target)return;
  report.failureStage='no_verified_edit';
  await ui.click('عرض اليوم '+(target.index+1));
  if(target.command){
   await changeActivity(ui,target);
   verifyActivity(before,current(),draft.view,target);
  }else{
   await ui.click(target.label);
   await ui.button(target.label).waitFor({state:'detached'});
   verifyChange(before,current(),target.choice);
  }
  report.editKind=target.command?.kind??'time';
  await ui.shot('edited');
  report.edited=true;
  delete report.failureStage;
 },'/trips/'+encodeURIComponent(before.id)+'/model');
 const final=current();
 report.failureStage='not_reopened';
 report.remainingConflicts=final.review.conflicts.length;
 settings.reopen();
 await session(ctx,settings,[],async ui=>{
  await ui.click(open);
  report.cards.reopened=await inspect(ui,final.view,'reopened');
  assert.deepEqual(current(),final);
  report.reopened=true;
  delete report.failureStage;
 });
 return report;
}
export async function checkArchive(options){
 const {withNativeTravelerArchiveCopy}=await import('../../scripts/research-general-traveler-answer-replay.mjs');
 const {store,owner,requestId,digest,testOnly=false}=options;
 const report={cards:{},recoveryMs:{},interactions:0,inspectionClicks:0,rejected:0,saved:false,edited:false,reopened:false,losses:[]};
 const result=await withNativeTravelerArchiveCopy(store,owner,requestId,digest,async settings=>{
  try{return await replay({...options,report},settings)}
  catch(error){
   if(!report.failureStage||error?.code==='GENERAL_NATIVE_REPLAY_SOURCE_CHANGED')throw error;
   throw Object.assign(new Error('Archive journey check failed',{cause:error}),{replayFailure:report.failureStage});
  }
 },{testOnly});
 report.journeyClicks=report.interactions-report.inspectionClicks;
 return {...result,integrityStatus:result.status,status:journeyStatus(result.proof)};
}
// Each case starts from its own verified copy, even after a successful edit.
export async function checkArchiveMatrix(options,evidenceRoot){
 const results=[];
 for(const viewport of viewports){
  for(const lost of [false,true]){
   const evidence=mkdtempSync(join(evidenceRoot,viewport.width+(lost?'-loss-':'-normal-')));
   const result=await checkArchive({...options,viewport,lost,evidence});
   const row={viewport,lost,...result};
   // Keep evidence beside its measurements, never include request IDs or paths.
   writeFileSync(join(evidence,'metrics.json'),JSON.stringify(row,null,2),{flag:'wx',mode:0o600});
   results.push(row);
  }
 }
 return results;
}
export async function checkAllArchives(options,evidenceRoot){
 const {readGeneralOperatorStore}=await import('../../scripts/research-general-operator-readback.mjs');
 const {store,owner,testOnly=false}=options;
 const read=()=>readGeneralOperatorStore(store,owner,{testOnly}).claims;
 const summary=await runArchiveChecks(read,(ordinal,requestId,digest)=>{
  const directory=mkdtempSync(join(evidenceRoot,'trip-'+ordinal+'-'));
  return checkArchiveMatrix({...options,requestId,digest},directory);
 });
 writeFileSync(join(evidenceRoot,'summary.json'),JSON.stringify(summary,null,2),{flag:'wx',mode:0o600});
 return summary;
}
async function main(){
 process.umask(0o077);
 const {RIHLA_GENERAL_OWNER_ID:owner,CHROME_BIN:executablePath}=process.env;
 const args=process.argv.slice(2);
 const all=args[0]==='--all';
 const [store,requestId,digest]=all?args.slice(1):args;
 restrictDesktopEnvironment(process.env);
 assert.ok(owner&&executablePath&&store);
 assert.equal(args.length,all?2:3);
 const root=mkdtempSync(join(tmpdir(),'rihla-private-'));
 let browser;
 try{
  const site=join(root,'site');
  exportGeneralOperatorWeb(site);
  browser=await chromium.launch({executablePath,headless:true});
  const evidenceRoot=mkdtempSync(join(homedir(),'RIHLA-Chrome-'));
  if(all){
   const summary=await checkAllArchives({browser,site,store,owner},evidenceRoot);
   console.log(JSON.stringify(summary));
   if(summary.status!=='passed')process.exitCode=1;
   return;
  }
  const results=await checkArchiveMatrix({browser,site,store,owner,requestId,digest},evidenceRoot);
  for(const result of results){
   console.log(JSON.stringify(result));
   if(result.status!=='passed')process.exitCode=1;
  }
 }finally{
  try{await browser?.close()}finally{rmSync(root,{recursive:true,force:true})}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 await main().catch(()=>{console.error('PRIVATE_CHROME_REPLAY_FAILED');process.exitCode=1});
}
