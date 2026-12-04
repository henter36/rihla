import { researchActivities } from '../server/research-plan.mjs';
import { enrichResearch } from '../server/research-enrich.mjs';
import { openStore } from '../server/store.mjs';
import { mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const [flag,destination,startDate,endDate,zone,basePlace,...prefs]=process.argv.slice(2);
if(!['--live','--resume','--offline','--enrich'].includes(flag)||!destination||!startDate||!endDate||!zone||!basePlace){
 console.error('Usage: npm run research:plan -- --live|--resume|--offline|--enrich Girona YYYY-MM-DD YYYY-MM-DD Europe/Madrid "Hotel name" [preferences]');
 process.exitCode=2;
}else{
 const store=openStore(':memory:');
 try{
  const input={destination,startDate,endDate,preferences:prefs.join(' ')||'تجارب محلية عائلية متنوعة',planning:{basePlace,zone,mode:'walk',start:540,end:1200}};
  const dir='.rihla-research',path=dir+'/checkpoint.json';
  let reuseReport;
  if(['--resume','--offline','--enrich'].includes(flag)){
   let saved;
   try{saved=JSON.parse(readFileSync(path,'utf8'))}catch(e){if(e.code==='ENOENT'){const error=new Error('لا توجد نقطة استئناف: لم يُحفظ بحث ناجح بعد. لا يعيد هذا الأمر البحث تلقائيًا.');error.code='NO_RESEARCH_CHECKPOINT';throw error;}throw e;}
   if(JSON.stringify(saved.input)!==JSON.stringify(input)||!Number.isFinite(saved.at)||Date.now()-saved.at>86400000||saved.at>Date.now()||saved.report?.status!=='research_candidate'||!Array.isArray(saved.report?.citationParts)||!saved.report?.sources?.length)throw Error('CHECKPOINT_MISMATCH_OR_EXPIRED');
   reuseReport=saved.report;
   console.error(flag==='--enrich'?'Local checkpoint loaded; bounded paid review follows.':flag==='--offline'?'Local checkpoint processing; no provider requests.':'Resuming extraction from local research checkpoint; no new web search.');
  }
  const onResearch=flag==='--live'?report=>{
   mkdirSync(dir,{recursive:true,mode:0o700});
   const tmp=dir+'/'+randomUUID()+'.tmp';
   writeFileSync(tmp,JSON.stringify({input,at:Date.now(),report}),{mode:0o600,flag:'wx'});
   renameSync(tmp,path);
   console.error('Research checkpoint saved locally; extraction starting.');
  }:undefined;
  const r=await researchActivities(input,{store,onResearch,reuseReport,localOnly:flag==='--offline'||flag==='--enrich'});
  if(flag==='--enrich'){
   const enriched=await enrichResearch(input,r,{store});
   const tmp=dir+'/'+randomUUID()+'.tmp';writeFileSync(tmp,JSON.stringify({input,at:Date.now(),result:enriched}),{mode:0o600,flag:'wx'});renameSync(tmp,dir+'/enriched.json');
   console.log(JSON.stringify(enriched,null,2));
  }else console.log(JSON.stringify({status:r.status,cards:r.cards,preview:r.preview,usage:r.usage,rejected:r.rejected,rejections:r.rejections,evidenceBlockCount:r.evidenceBlockCount,extractionMode:r.extractionMode,unparsedEvidenceBlocks:r.unparsedEvidenceBlocks,verificationQueue:r.verificationQueue},null,2));
 }catch(e){console.error(e.code||'FAILED',e.code||e.status===400||e.message==='CHECKPOINT_MISMATCH_OR_EXPIRED'||e.code==='ENOENT'?e.message:'Research failed');process.exitCode=1}
 finally{store.close()}
}
