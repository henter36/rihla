// Explicit operator entrance for the approved #603 public-case pilot.
import {runApprovedWholePilot,wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
const [flag,runId,...extra]=process.argv.slice(2);
try{
 if(flag==='--plan'&&runId===undefined){
  console.log(JSON.stringify(wholePilotPreflight(),null,2));
 }else if(flag==='--execute'&&runId!==undefined&&extra.length===0){
  const result=await runApprovedWholePilot(runId);
  console.log(JSON.stringify({runId,status:result.status,result:result.result??null,
   elapsedMs:result.elapsedMs,searchObserved:result.searchObserved??null,usage:result.usage??null,
   errorCode:result.errorCode??null},null,2));
  if(result.result!=='conditional_draft'||result.searchObserved!==true)process.exitCode=1;
 }else{
  console.error('Usage: node --env-file-if-exists=.env scripts/research-whole-reference-pilot.mjs --plan|--execute RUN_ID');
  process.exitCode=1;
 }
}catch(error){
 console.error(typeof error.code==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(error.code)?error.code:'PILOT_FAILED');
 process.exitCode=1;
}
