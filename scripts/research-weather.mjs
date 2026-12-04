import {readFileSync} from 'node:fs';
import {weatherTemplate,weatherPlan,previewWeather} from '../server/research-weather.mjs';
const [flag,scope,...args]=process.argv.slice(2);
try{
 if(!['--template','--plan','--live'].includes(flag)||!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||args.length!==(flag==='--template'?0:1))throw Object.assign(Error('Usage: npm run research:weather -- --template unified|JOURNEY_ID | --plan|--live unified|JOURNEY_ID config.json'),{code:'BAD_INPUT'});
 const saved=JSON.parse(readFileSync(scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json','utf8'));
 const result=flag==='--template'?weatherTemplate(saved):flag==='--plan'?weatherPlan(saved,JSON.parse(readFileSync(args[0],'utf8'))):await previewWeather(saved,JSON.parse(readFileSync(args[0],'utf8')));
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e.code??'WEATHER_PREVIEW_FAILED');process.exitCode=1}
