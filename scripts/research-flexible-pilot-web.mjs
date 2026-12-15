// Private operator entry. Review is synthetic, live requires local reviewed
// files and explicit enablement. Never starts a provider request on startup.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createFlexiblePilotReviewFixture} from '../server/flexible-pilot-review-fixture.mjs';
import {createFlexiblePilotProviderWebServer} from '../server/flexible-pilot-web-review.mjs';
import {startFlexiblePilotStaticWeb} from '../server/flexible-pilot-web-static.mjs';
let host;
try{
 const args=process.argv.slice(2);
 const webIndex=args.indexOf('--web');
 const directory=webIndex===-1?null:args[webIndex+1];
 if(webIndex!==-1&&(webIndex!==args.length-2||!isAbsolute(directory??''))){
  throw Object.assign(new Error('PILOT_WEB_ARGUMENTS_INVALID'),{code:'PILOT_WEB_ARGUMENTS_INVALID'});
 }
 const [flag,cardPath,approvalPath,...extra]=webIndex===-1?args:args.slice(0,webIndex);
 if(flag==='--review'&&cardPath===undefined){host=createFlexiblePilotReviewFixture()}
 else if(flag==='--live'&&typeof cardPath==='string'&&typeof approvalPath==='string'&&
  isAbsolute(cardPath)&&isAbsolute(approvalPath)&&extra.length===0){
  host=createFlexiblePilotProviderWebServer({rateCard:JSON.parse(readFileSync(cardPath,'utf8')),
   approval:JSON.parse(readFileSync(approvalPath,'utf8'))});
 }else{throw Object.assign(new Error('PILOT_WEB_ARGUMENTS_INVALID'),{code:'PILOT_WEB_ARGUMENTS_INVALID'})}
 const base=directory===null?await host.listen():await startFlexiblePilotStaticWeb(host,directory);
 // Private operator console only; the ephemeral session token is not in the build.
 console.log(JSON.stringify({mode:flag==='--review'?'injected_test':'provider_ready_no_dispatch',base,token:host.token,networkExecuted:false}));
 for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>host.server.close());
}catch(error){host?.cleanup();console.error(error.code??'PILOT_WEB_START_FAILED');process.exitCode=1}
