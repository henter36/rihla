// Operator-only readback. It cannot start a provider request.
import {readFileSync} from 'node:fs';
import {replayWholeReferencePilot} from '../server/reference-whole-pilot-replay.mjs';
const [claimPath,reportPath,...extra]=process.argv.slice(2);
try{
 if(!claimPath||!reportPath||extra.length)throw Object.assign(new Error('PILOT_REPLAY_PATHS_REQUIRED'),{code:'PILOT_REPLAY_PATHS_REQUIRED'});
 const result=replayWholeReferencePilot(readFileSync(claimPath,'utf8'),readFileSync(reportPath,'utf8'));
 console.log(JSON.stringify(result,null,2));
}catch(error){
 console.error(typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PILOT_REPLAY_FAILED');
 process.exitCode=1;
}
