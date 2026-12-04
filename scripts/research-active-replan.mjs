import {readFileSync} from 'node:fs';
import {replanTemplate,prepareReplan,previewActiveReplan} from '../server/research-active-replan.mjs';
const [flag,scope,...args]=process.argv.slice(2);
try{
 if(!['--template','--prepare','--live'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length!==(flag==='--template'?1:2))throw Object.assign(Error('Usage: npm run research:replan -- --template unified|JOURNEY_ID DAY_ID | --prepare|--live unified|JOURNEY_ID state.json selection.json'),{code:'BAD_INPUT'});
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 if(flag==='--template')console.log(JSON.stringify(replanTemplate(saved,args[0]),null,2));
 else{
  const state=JSON.parse(readFileSync(args[0],'utf8')),selection=JSON.parse(readFileSync(args[1],'utf8'));
  if(flag==='--live'&&!process.env.GOOGLE_MAPS_API_KEY)throw Object.assign(Error('Map key required'),{code:'NOT_CONFIGURED'});
  const result=flag==='--prepare'?prepareReplan(saved,state,selection):await previewActiveReplan(saved,state,selection);
  const {working,...output}=result;console.log(JSON.stringify(output,null,2));
 }
}catch(e){console.error(e.code??'ACTIVE_REPLAN_FAILED');process.exitCode=1}
