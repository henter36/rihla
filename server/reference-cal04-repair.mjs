// Owner decision #603/7981034827: re-read the one consumed CAL-04 from a
// private local pair, independently pinned. No live environment or provider.
import {lstatSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {homedir} from 'node:os';
import {calibrationCase} from './reference-whole-calibration-cases.mjs';
import {calibrationStorage,REHEARSAL} from './reference-whole-pilot-selection.mjs';
import {readWholePilotArtifacts,matchesWholePilotBenchmark} from './reference-whole-pilot-artifacts.mjs';
import {projectCal04Repair,projectCal05Repair,projectCal06Repair,projectCal07Repair,projectCal08Repair} from './reference-whole-pilot-replay.mjs';
import {reviewCalendar} from './reference-whole-pilot-web-access.mjs';

const cal04='MAD-SEV-CAL-04-20270122',cal05='CPT-CAL-05-20270215',cal06='PAR-CAL-06-20270202',cal07='TYO-CAL-07-20270318',cal08='IST-CAL-08-20270205';
const repairErrors=new Map([[cal04,'CAL04_PRIVATE_REPAIR_REQUIRED'],[cal05,'CAL05_PRIVATE_REPAIR_REQUIRED'],[cal06,'CAL06_PRIVATE_REPAIR_REQUIRED'],[cal07,'CAL07_PRIVATE_REPAIR_REQUIRED'],[cal08,'CAL08_PRIVATE_REPAIR_REQUIRED']]);
const invalid=runId=>{const code=repairErrors.get(runId);return Object.assign(new Error(code),{code})};
function ownedPrivate(info){
 return (typeof process.getuid!=='function'||info.uid===process.getuid())&&(info.mode&0o077)===0;
}
function privatePair(directory,runId){
 if(typeof directory!=='string'||!isAbsolute(directory)||realpathSync(directory)!==directory||
  directory===join(realpathSync(homedir()),calibrationStorage(runId).directoryName))throw invalid(runId);
 const dir=lstatSync(directory);
 if(!dir.isDirectory()||!ownedPrivate(dir))throw invalid(runId);
 for(const name of [runId+'.claim.json',runId+'.json']){
  const file=lstatSync(join(directory,name));
  if(!file.isFile()||file.nlink!==1||!ownedPrivate(file))throw invalid(runId);
 }
}
function readConsumedRepair({directory,claimSha256,reportSha256}={},runId,project){
 try{
  privatePair(directory,runId);
  const {input}=calibrationCase(runId);
  // Synthetic configuration only constructs the historical fingerprint.
  // This function does not accept a fetcher, API key, or provider enablement.
  const env={RIHLA_REFERENCE_PILOT_DIR:directory,RIHLA_WHOLE_PILOT_RUN:runId,RIHLA_CALIBRATION_WEB:runId,
   RIHLA_PLAN_MODEL:'gpt-6.2-sol',OPENAI_API_KEY:'synthetic-only',[REHEARSAL]:()=>{throw invalid(runId)}};
  const {claimText,reportText}=readWholePilotArtifacts(env);
  const {projection,...evidence}=project(claimText,reportText,{env,claimSha256,reportSha256});
  if(evidence.result==='conditional_draft'&&matchesWholePilotBenchmark(evidence.metrics,env)){
   return {input,requestId:input.requestId,runId,projection,evidence};
  }
  // Do not provide a save capability for a genuine conflict or another
  // candidate. Reuse the existing bounded review envelope.
  const review=projection.status==='review_needed'?reviewCalendar(projection,JSON.parse(reportText)):undefined;
  return {input,requestId:input.requestId,runId,projection:null,evidence,review};
 }catch{throw invalid(runId)}
}

export function readCal04Repair(options){return readConsumedRepair(options,cal04,projectCal04Repair)}
export function readCal05Repair(options){return readConsumedRepair(options,cal05,projectCal05Repair)}

export function readCal06Repair(options){return readConsumedRepair(options,cal06,projectCal06Repair)}

export function readCal07Repair(options){return readConsumedRepair(options,cal07,projectCal07Repair)}

export function readCal08Repair(options){return readConsumedRepair(options,cal08,projectCal08Repair)}
