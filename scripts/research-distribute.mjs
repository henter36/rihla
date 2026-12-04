import { readFileSync } from 'node:fs';
import { redistributeDays } from '../server/research-distribution.mjs';
const [scope,...rest]=process.argv.slice(2);
try{
 if(!/^[A-Za-z0-9_-]{1,64}$/.test(scope??'')||rest.length)throw Object.assign(Error('Usage: npm run research:distribute -- unified|JOURNEY_ID'),{code:'BAD_INPUT'});
 const path=scope==='unified'?'.rihla-research/unified.json':'.rihla-research/journeys/'+scope+'.json';
 const saved=JSON.parse(readFileSync(path,'utf8'));
 console.log(JSON.stringify(redistributeDays(saved),null,2));
}catch(e){console.error(e.code??'DISTRIBUTION_FAILED');process.exitCode=1}
