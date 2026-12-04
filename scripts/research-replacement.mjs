import {readFileSync} from 'node:fs';
import {replacementPlan,previewReplacement,discoverReplacement} from '../server/research-replacement.mjs';
const [flag,scope,...args]=process.argv.slice(2);
try{
 if(!['--plan','--routes','--discover'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length!==(flag==='--routes'?4:3))throw Object.assign(Error('Usage: npm run research:replace -- --plan|--discover unified|JOURNEY_ID state.json selection.json TARGET_ID | --routes unified|JOURNEY_ID state.json selection.json TARGET_ID chosen.json'),{code:'BAD_INPUT'});
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 const state=JSON.parse(readFileSync(args[0],'utf8')),selection=JSON.parse(readFileSync(args[1],'utf8')),target=args[2];
 const result=flag==='--plan'?replacementPlan(saved,state,selection,target):flag==='--discover'?await discoverReplacement(saved,state,selection,target):await previewReplacement(saved,state,selection,target,JSON.parse(readFileSync(args[3],'utf8')));
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.code??'REPLACEMENT_FAILED');process.exitCode=1}
