import { discover } from '../server/providers.mjs';
import { research } from '../server/validate.mjs';
const [flag,destination,startDate,endDate,...prefs]=process.argv.slice(2);
if(flag!=='--live'||!destination||!startDate||!endDate){
  console.error('Usage: npm run research:live -- --live Girona YYYY-MM-DD YYYY-MM-DD [preferences]');
  process.exitCode=2;
}else{
  try{
    const input=research({destination,startDate,endDate,preferences:prefs.join(' ')||'تجارب محلية عائلية متنوعة'});
    const result=await discover(input);
    console.log(JSON.stringify(result,null,2));
  }catch(e){console.error(e.code||'FAILED',e.status===400?'Invalid research input':e.code?e.message:'Research failed');process.exitCode=1;}
}
