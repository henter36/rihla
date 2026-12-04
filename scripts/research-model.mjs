import {readFileSync} from 'node:fs';
import {projectResearchDraft} from '../server/trip-model.mjs';
try{
 const [scope,...args]=process.argv.slice(2);
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length)throw Object.assign(Error('Usage: npm run research:model -- unified|JOURNEY_ID'),{code:'BAD_INPUT'});
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 console.log(JSON.stringify(projectResearchDraft(saved),null,2));
}catch(e){console.error(e.code??'RESEARCH_MODEL_FAILED');process.exitCode=1}
