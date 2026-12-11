// Read-only public pilot replay. Does not load .env, dispatch or save trips.
import {readFileSync} from 'node:fs';
import {replayReferencePilot} from '../server/reference-pilot-replay.mjs';
const [report,evidence,...extra]=process.argv.slice(2);
try{
 if(!report||extra.length){throw Object.assign(new Error('REFERENCE_REPLAY_ARGUMENTS'),{code:'REFERENCE_REPLAY_ARGUMENTS'})}
 const result=replayReferencePilot(readFileSync(report,'utf8'),{
  evidenceText:evidence===undefined?undefined:readFileSync(evidence,'utf8')
 });
 console.log(JSON.stringify(result,null,2));
 if(result.diagnosticsAfter.length){process.exitCode=1}
}catch(error){
 console.error(typeof error.code==='string'?error.code:'REFERENCE_REPLAY_FAILED');
 process.exitCode=1;
}
