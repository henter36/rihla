import { readFileSync,writeFileSync,renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { unifiedResearch } from '../server/research-unified.mjs';
import { restoreSupplement } from '../server/research-replay.mjs';
const args=process.argv.slice(2);
if(args.length>1||(args.length===1&&args[0]!=='--supplement')){
 console.error('Usage: npm run research:unified [-- --supplement]');process.exitCode=2;
}else try{
 const dir='.rihla-research';
 let saved=JSON.parse(readFileSync(dir+'/enriched.json','utf8'));
 try{saved=restoreSupplement(saved,JSON.parse(readFileSync(dir+'/unified.json','utf8')));}catch(e){if(e.code!=='ENOENT')throw e;}
 const inspection=JSON.parse(readFileSync(dir+'/source-inspection.json','utf8'));
 const supplement=args[0]==='--supplement';
 if(supplement&&(!Number.isFinite(saved.at)||Date.now()-saved.at>86400000||saved.at>Date.now()))throw Object.assign(Error('Saved enrichment is stale'),{code:'ENRICHMENT_STALE'});
 const result=await unifiedResearch(saved,inspection,{supplement});
 const tmp=dir+'/'+randomUUID()+'.tmp';
 writeFileSync(tmp,JSON.stringify({input:saved.input,at:Date.now(),result},null,2),{mode:0o600,flag:'wx'});renameSync(tmp,dir+'/unified.json');
 console.log(JSON.stringify({status:result.status,canApprove:result.canApprove,providerRequests:result.providerRequests,sourceRequests:result.sourceRequests,summary:result.summary,directFieldSummary:result.directFieldSummary,activities:result.activities.map(a=>({id:a.id,name:a.name,status:a.status,directEvidenceCount:a.directEvidenceCount,directCandidateDates:a.directCandidateDates,issues:a.issues,missing:a.missing})),coverage:result.preview.coverageQuality,alternatives:result.alternatives,supplementalCandidates:result.supplementalCandidates.map(c=>({id:c.id,name:c.name,place:c.place,calendar:c.calendar,sourceHosts:[...new Set((c.sources??[]).flatMap(s=>{try{const u=new URL(s.url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port?[u.hostname]:[]}catch{return []}}))]})),supplementAttempt:result.supplementAttempt,previousSupplementAttempt:result.previousSupplementAttempt},null,2));
}catch(e){console.error(e.code==='ENOENT'?'Missing saved enrichment or source inspection.':e.code==='ENRICHMENT_STALE'?'ENRICHMENT_STALE: refresh research deliberately before paid supplementation.':'UNIFIED_RESEARCH_FAILED');process.exitCode=1}
