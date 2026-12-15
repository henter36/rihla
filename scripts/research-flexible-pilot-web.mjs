// Private operator entry. Review is synthetic, live requires local reviewed
// files and explicit enablement. Never starts a provider request on startup.
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {createFlexiblePilotReviewFixture} from '../server/flexible-pilot-review-fixture.mjs';
import {createFlexiblePilotProviderWebServer} from '../server/flexible-pilot-web-review.mjs';
try{
 const [flag,cardPath,approvalPath,...extra]=process.argv.slice(2);
 let host;
 if(flag==='--review'&&cardPath===undefined){host=createFlexiblePilotReviewFixture()}
 else if(flag==='--live'&&typeof cardPath==='string'&&typeof approvalPath==='string'&&
  isAbsolute(cardPath)&&isAbsolute(approvalPath)&&extra.length===0){
  host=createFlexiblePilotProviderWebServer({rateCard:JSON.parse(readFileSync(cardPath,'utf8')),
   approval:JSON.parse(readFileSync(approvalPath,'utf8'))});
 }else{throw Object.assign(new Error('PILOT_WEB_ARGUMENTS_INVALID'),{code:'PILOT_WEB_ARGUMENTS_INVALID'})}
 const base=await host.listen();
 console.log(JSON.stringify({mode:flag==='--review'?'injected_test':'provider_ready_no_dispatch',base,token:host.token,networkExecuted:false}));
 for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>host.server.close());
}catch(error){console.error(error.code??'PILOT_WEB_START_FAILED');process.exitCode=1}
