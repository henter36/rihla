// Explicit operator execution only; no traveler data, no automatic retry.
// Same run id cannot be reused after failure or an ambiguous outcome.
import {writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {performance} from 'node:perf_hooks';
import {dailyLimit} from '../server/provider-usage.mjs';
import {madridReferenceCase,referencePilotPlan,referencePilotReport} from '../server/reference-pilot-report.mjs';
import {runReferencePlanPilot} from '../server/reference-plan-task-transport.mjs';

const [flag,runId,...extra]=process.argv.slice(2),env=process.env;
async function execute(){
 if(env.RIHLA_REFERENCE_PILOT!=='1'||!env.RIHLA_PLAN_MODEL?.trim()||!env.OPENAI_API_KEY||!dailyLimit('openai',env)){
  throw Object.assign(new Error('PILOT_CONFIGURATION_REQUIRED'),{code:'PILOT_CONFIGURATION_REQUIRED'});
 }
 const dir=env.RIHLA_REFERENCE_PILOT_DIR;
 if(!dir||!isAbsolute(dir)||!runId||!/^[A-Za-z0-9_-]{1,64}$/.test(runId)||extra.length){
  throw Object.assign(new Error('PILOT_RUN_ID_OR_DIRECTORY_INVALID'),{code:'PILOT_RUN_ID_OR_DIRECTORY_INVALID'});
 }
 const path=join(dir,runId+'.json'),sample=madridReferenceCase(),plan=referencePilotPlan(env);
 // Exclusive durable claim before dispatch; failure is not an invitation to
 // retry. Operator must deliberately choose a different run id for a new test.
 writeFileSync(path,JSON.stringify({...plan,networkExecuted:null,runId,status:'started'},null,2),{flag:'wx',mode:0o600});
 const started=performance.now();
 let report;
 try{
  const response=await runReferencePlanPilot(sample.input,{env,tripDays:sample.days});
  report={runId,...referencePilotReport(response,{env,sample,elapsedMs:Math.round(performance.now()-started)})};
 }catch(error){
  report={...plan,networkExecuted:null,runId,status:'failed_or_unknown',elapsedMs:Math.round(performance.now()-started),
   errorCode:typeof error.code==='string'?error.code:'PILOT_FAILED'};
 }
 writeFileSync(path,JSON.stringify(report,null,2));
 console.log(JSON.stringify({runId,result:report.result??report.status,elapsedMs:report.elapsedMs,usage:report.usage??null},null,2));
 if(report.result!=='plan'){process.exitCode=1}
}
try{
 if(flag==='--plan'&&runId===undefined){console.log(JSON.stringify(referencePilotPlan(env),null,2))}
 else if(flag==='--execute'){await execute()}
 else{console.error('Usage: node --env-file-if-exists=.env scripts/research-reference-pilot.mjs --plan|--execute RUN_ID');process.exitCode=1}
}catch(error){console.error(typeof error.code==='string'?error.code:'PILOT_FAILED');process.exitCode=1}
