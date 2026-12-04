import { readFileSync } from 'node:fs';
import { adaptationTemplate,assessAdaptation } from '../server/research-adaptation.mjs';
const [flag,scope,...args]=process.argv.slice(2);
try{
 if(!['--template','--preview'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length!==(flag==='--preview'?1:0))throw Object.assign(Error('Usage: npm run research:adapt -- --template unified|JOURNEY_ID | --preview unified|JOURNEY_ID report.json'),{code:'BAD_INPUT'});
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 console.log(JSON.stringify(flag==='--template'?adaptationTemplate(saved):assessAdaptation(saved,JSON.parse(readFileSync(args[0],'utf8'))),null,2));
}catch(e){console.error(e.code??'ADAPTATION_FAILED');process.exitCode=1}
