import {calibrationCase} from './reference-whole-calibration-cases.mjs';
// Explicit allowlist, chosen only from trusted operator configuration.
export const ORIGINAL_RUN='MAD-SEV-WHOLE-01-7852805647';
export const SECOND_RUN='MAD-SEV-WHOLE-02-20261219';
export const SECOND_ID='6e1dccfe-de15-4bde-baa4-506254ae67b8';
// An in-process test transport marks this proposal. No process.env string
// can opt a launcher or a live approval into the rehearsal.
export const REHEARSAL=Symbol('traveler calibration offline transport');
export const CALIBRATION_RUN='MAD-SEV-CAL-03-20270122';
export const CALIBRATION_ID='33333333-3333-4333-8333-333333333333';
export const CALIBRATION_TIMEOUT_MS=420000;
const EXTENDED_CALIBRATION_TIMEOUT_MS=900000;
export function calibrationRun(runId){
 if(runId===CALIBRATION_RUN)return {number:'03',runId,requestId:CALIBRATION_ID};
 const selected=calibrationCase(runId);
 return selected?{number:selected.number,runId,requestId:selected.requestId}:null;
}
export function liveCalibration(env){
 const run=env.RIHLA_WHOLE_PILOT_RUN;
 if(run===CALIBRATION_RUN)return env.RIHLA_CAL03_WEB===run&&env.RIHLA_CALIBRATION_WEB===undefined;
 return Boolean(calibrationRun(run))&&env.RIHLA_CALIBRATION_WEB===run&&env.RIHLA_CAL03_WEB===undefined;
}
// Historical CAL-03 keeps its exact request and timeout. Only the five
// approved new cases get more headroom; all other callers keep their defaults.
export function calibrationTimeoutMs(env){
 if(!liveCalibration(env))return null;
 return env.RIHLA_WHOLE_PILOT_RUN===CALIBRATION_RUN?CALIBRATION_TIMEOUT_MS:EXTENDED_CALIBRATION_TIMEOUT_MS;
}
export function calibrationHoldMs(env){
 const timeoutMs=calibrationTimeoutMs(env);
 return timeoutMs===null?undefined:timeoutMs+60000;
}
export function calibrationStorage(runId){
 const run=calibrationRun(runId);
 if(!run)return null;
 const name='CAL'+run.number,scope='cal'+run.number;
 return {...run,usageName:name+'.usage.sqlite',directoryName:'.rihla-'+scope+'-'+runId.slice(-8),testScope:scope+'_injected_test',
  liveScope:scope+'_one_paid_web_search_plan',decisionPrefix:name+'_Sentinel_'};
}
function calibrationSelected(env){
 if(env.RIHLA_WHOLE_SOL_LIVE_WEB!==undefined||env.RIHLA_PLAN_MODEL!=='gpt-6.2-sol')return false;
 if(typeof env[REHEARSAL]==='function'&&env[REHEARSAL]!==globalThis.fetch&&env.OPENAI_API_KEY==='synthetic-only'){
  return liveCalibration(env)||(env.RIHLA_WHOLE_PILOT_RUN===CALIBRATION_RUN&&env.RIHLA_CAL03_WEB===undefined&&env.RIHLA_CALIBRATION_WEB===undefined);
 }
 return liveCalibration(env)&&env[REHEARSAL]===undefined&&typeof env.OPENAI_API_KEY==='string'&&
  Boolean(env.OPENAI_API_KEY.trim())&&env.OPENAI_API_KEY!=='synthetic-only';
}
export function selectWholePilot(env){
 const runId=env.RIHLA_WHOLE_PILOT_RUN??ORIGINAL_RUN;
 if((env.RIHLA_CAL03_WEB!==undefined||env.RIHLA_CALIBRATION_WEB!==undefined)&&!liveCalibration(env))throw Object.assign(new Error('PILOT_RUN_NOT_APPROVED'),{code:'PILOT_RUN_NOT_APPROVED'});
 const calibration=calibrationRun(runId);
 if(calibration&&calibrationSelected(env)){
  return {runId,requestId:calibration.requestId,
   budget:{reasoning:{effort:'medium'},max_tool_calls:16,max_output_tokens:calibration.number==='03'?24000:48000}};
 }
 if(runId===ORIGINAL_RUN)return {runId,requestId:'11111111-1111-4111-8111-111111111111'};
 if(runId===SECOND_RUN&&env.RIHLA_PLAN_MODEL==='gpt-6.2-sol')return {runId,requestId:SECOND_ID,
  budget:{reasoning:{effort:'medium'},max_tool_calls:16,max_output_tokens:24000}};
 throw Object.assign(new Error('PILOT_RUN_NOT_APPROVED'),{code:'PILOT_RUN_NOT_APPROVED'});
}
