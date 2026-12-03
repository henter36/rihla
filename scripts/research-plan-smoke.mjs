import { researchActivities } from '../server/research-plan.mjs';
import { openStore } from '../server/store.mjs';
const [flag,destination,startDate,endDate,zone,basePlace,...prefs]=process.argv.slice(2);
if(flag!=='--live'||!destination||!startDate||!endDate||!zone||!basePlace){
 console.error('Usage: npm run research:plan -- --live Girona YYYY-MM-DD YYYY-MM-DD Europe/Madrid "Hotel name" [preferences]');
 process.exitCode=2;
}else{
 const store=openStore(':memory:');
 try{
  const r=await researchActivities({destination,startDate,endDate,preferences:prefs.join(' ')||'تجارب محلية عائلية متنوعة',planning:{basePlace,zone,mode:'walk',start:540,end:1200}},{store});
  console.log(JSON.stringify({status:r.status,cards:r.cards,preview:r.preview,usage:r.usage,rejected:r.rejected},null,2));
 }catch(e){console.error(e.code||'FAILED',e.code||e.status===400?e.message:'Research failed');process.exitCode=1}
 finally{store.close()}
}
