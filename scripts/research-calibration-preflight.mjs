#!/usr/bin/env node
// Operator-only receipt preparation. This script cannot dispatch. The live
// launcher may read the resulting receipt only after the owner runs it.
import {mkdirSync,realpathSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {CALIBRATION_DECISION_URL,calibrationCase} from '../server/reference-whole-calibration-cases.mjs';
import {calibrationStorage,REHEARSAL,liveCalibration} from '../server/reference-whole-pilot-selection.mjs';
import {wholePilotPreflight} from '../server/reference-whole-pilot-runner.mjs';
import {calibrationApproval} from '../server/reference-whole-pilot-approval.mjs';

const fail=()=>Object.assign(new Error('CALIBRATION_PREPARATION_REQUIRED'),{code:'CALIBRATION_PREPARATION_REQUIRED'});
function selected(runId){
 const row=calibrationCase(runId),storage=calibrationStorage(runId);
 if(!row||!storage)throw fail();
 return {row,storage};
}
export function planCalibration(runId){
 const {row,storage}=selected(runId);
 const env={RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,RIHLA_PLAN_MODEL:'gpt-6.2-sol',
  OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>{throw fail()}};
 const {plan,requestFingerprint}=wholePilotPreflight(env);
 return {caseId:row.caseId,runId,requestId:row.requestId,directoryName:storage.directoryName,usageName:storage.usageName,
  input:row.input,scenario:row.scenario,settings:plan.settings,requestFingerprint,networkExecuted:false};
}
export function prepareCalibrationReceipt(env=process.env){
 const runId=env.RIHLA_WHOLE_PILOT_RUN,{row,storage}=selected(runId);
 const directory=join(realpathSync(homedir()),storage.directoryName),usageDatabase=join(directory,storage.usageName);
 const preflight=wholePilotPreflight(env),{configuration,plan,requestFingerprint}=preflight;
 if(!liveCalibration(env)||env[REHEARSAL]!==undefined||env.OPENAI_API_KEY==='synthetic-only'||
  !configuration.explicitEnablement||!configuration.keyConfigured||env.RIHLA_OPENAI_DAILY_LIMIT!=='1'||
  env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS!=='1'||env.RIHLA_REFERENCE_PILOT_DIR!==directory||env.RIHLA_USAGE_DB!==usageDatabase)throw fail();
 // Do not repair, replace, delete or create an alternate directory after an
 // uncertain preparation or attempt. Recovery reads the original files.
 mkdirSync(directory,{mode:0o700});
 const approvedAt=Date.now(),receipt={version:1,scope:storage.liveScope,runId,requestId:row.requestId,model:plan.model,
  requestFingerprint,timeoutMs:plan.settings.timeoutMs,attempts:1,usageDatabase,approvedAt,expiresAt:approvedAt+3600000,
  decisionRef:storage.decisionPrefix+randomBytes(16).toString('hex'),decisionURL:CALIBRATION_DECISION_URL};
 writeFileSync(join(directory,runId+'.approval.json'),JSON.stringify(receipt,null,2),{flag:'wx',mode:0o600,flush:true});
 if(!calibrationApproval(env,preflight,globalThis.fetch))throw fail();
 return {caseId:row.caseId,runId,requestId:row.requestId,requestFingerprint,expiresAt:receipt.expiresAt,networkExecuted:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const [mode,runId,...extra]=process.argv.slice(2);
  if(extra.length)throw fail();
  if(mode==='--plan'&&runId)console.log(JSON.stringify(planCalibration(runId),null,2));
  else if(mode==='--prepare'&&runId===process.env.RIHLA_WHOLE_PILOT_RUN)console.log(JSON.stringify(prepareCalibrationReceipt(),null,2));
  else throw fail();
 }catch{console.error('CALIBRATION_PREPARATION_REQUIRED: inspect the fixed local directory; do not recreate a consumed or uncertain receipt.');process.exitCode=1}
}
