import { readFileSync,writeFileSync,renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { inspectSources } from '../server/research-source-inspection.mjs';
import { restoreSupplement } from '../server/research-replay.mjs';
const [flag,...args]=process.argv.slice(2);
if(flag!=='--live'||!args.length||args.some(s=>!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(s))){
 console.error('Usage: npm run research:sources -- --live approved-host.example [another-host.example]');process.exitCode=2;
}else{
 try{
  let saved=JSON.parse(readFileSync('.rihla-research/enriched.json','utf8'));
  try{saved=restoreSupplement(saved,JSON.parse(readFileSync('.rihla-research/unified.json','utf8')));}catch(e){if(e.code!=='ENOENT')throw e;}
  const result=await inspectSources(saved,{hosts:new Set(args.map(s=>s.toLowerCase()))});
  const tmp='.rihla-research/'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify({at:Date.now(),result},null,2),{mode:0o600,flag:'wx'});renameSync(tmp,'.rihla-research/source-inspection.json');
  console.log(JSON.stringify(result,null,2));
 }catch(e){console.error(typeof e.code==='string'?e.code:'SOURCE_INSPECTION_FAILED');process.exitCode=1}
}
