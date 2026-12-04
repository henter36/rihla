import { readFileSync,writeFileSync,renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { attributeSourceFields } from '../server/research-source-fields.mjs';
try{
 const saved=JSON.parse(readFileSync('.rihla-research/enriched.json','utf8'));
 const inspection=JSON.parse(readFileSync('.rihla-research/source-inspection.json','utf8'));
 const result=attributeSourceFields(saved,inspection);
 const tmp='.rihla-research/'+randomUUID()+'.tmp';
 writeFileSync(tmp,JSON.stringify({at:Date.now(),result},null,2),{mode:0o600,flag:'wx'});
 renameSync(tmp,'.rihla-research/source-fields.json');
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.code==='ENOENT'?'Missing saved enrichment or inspection.':'Invalid saved source evidence.');process.exitCode=1}
