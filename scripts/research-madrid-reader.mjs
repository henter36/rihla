// Run explicitly from the same checkout/environment as the V3 pilot.
// No OpenAI configuration is needed. --plan does not make network requests.
import {probeMadridReader} from '../server/research-madrid-reader-probe.mjs';
const [flag,...extra]=process.argv.slice(2);
if(!['--plan','--check'].includes(flag)||extra.length){
 console.error('Usage: node --env-file-if-exists=.env scripts/research-madrid-reader.mjs --plan|--check');
 process.exitCode=1;
}else{
 try{
  const hosts=new Set((process.env.RIHLA_GENERATION_HOSTS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
  const result=await probeMadridReader(hosts,{execute:flag==='--check'});
  console.log(JSON.stringify(result,null,2));
  if(flag==='--check'&&result.retrieved!==result.configuredHosts)process.exitCode=1;
 }catch{console.error('READER_PROBE_CONFIGURATION_INVALID');process.exitCode=1}
}
