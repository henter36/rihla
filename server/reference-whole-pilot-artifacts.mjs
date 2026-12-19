// Trusted operator directory and fixed public-pilot artifact names. Shared by
// the offline CLI and operator web adapter; never accept a path from a request.
import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {APPROVED_WHOLE_PILOT_RUN} from './reference-whole-pilot-runner.mjs';
import {wholeReferencePilotPlan} from './reference-whole-pilot-report.mjs';
const fail=code=>Object.assign(new Error(code),{code});

export function wholePilotDirectory(env){
 const configured=env.RIHLA_REFERENCE_PILOT_DIR;
 if(!configured||!isAbsolute(configured))throw fail('REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
 const dir=realpathSync(configured),info=statSync(dir);
 if(!info.isDirectory()||(info.mode&0o022)!==0)throw fail('REFERENCE_WHOLE_ACCEPTANCE_DIRECTORY_REQUIRED');
 return dir;
}
function readArtifact(directory,name,allowMissing){
 const path=join(directory,name);
 let before;
 try{before=lstatSync(path)}catch(error){
  if(allowMissing&&error.code==='ENOENT')return null;
  throw error;
 }
 if(!before.isFile()||before.nlink!==1)throw fail('REFERENCE_WHOLE_ACCEPTANCE_ARTIFACT_INVALID');
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const info=fstatSync(fd);
  if(!info.isFile()||info.nlink!==1||info.dev!==before.dev||info.ino!==before.ino){
   throw fail('REFERENCE_WHOLE_ACCEPTANCE_ARTIFACT_INVALID');
  }
  return readFileSync(fd,'utf8');
 }finally{closeSync(fd)}
}
export function readWholePilotArtifacts(env,{allowMissing=false}={}){
 const dir=wholePilotDirectory(env),runId=APPROVED_WHOLE_PILOT_RUN;
 return {claimText:readArtifact(dir,runId+'.claim.json',allowMissing),
  reportText:readArtifact(dir,runId+'.json',allowMissing)};
}
// This criterion applies to the fixed public benchmark, not general journeys.
export function matchesWholePilotBenchmark(metrics){
 if(!metrics?.expectedDatesMatched||!metrics.expectedCityLabelsMatched)return false;
 const {expectedCityLabels}=wholeReferencePilotPlan({});
 const cities=metrics.cities.map(city=>city.trim().toLowerCase());
 let last=-1;
 for(const labels of expectedCityLabels){
  last=cities.findIndex((city,i)=>i>last&&labels.some(label=>label.toLowerCase()===city));
  if(last<0)return false;
 }
 return true;
}
