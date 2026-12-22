// Private operator-side record. The record references consent obtained out of
// band; it is not a signature or a substitute for that consent.
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {CALIBRATION_ID,CALIBRATION_RUN,liveCalibration,REHEARSAL,SECOND_ID,SECOND_RUN} from './reference-whole-pilot-selection.mjs';

function localReceipt(path){
 const before=lstatSync(path);
 if(!before.isFile()||before.nlink!==1||(before.mode&0o077)!==0||before.size>4096)return null;
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const after=fstatSync(fd);
  if(!after.isFile()||after.nlink!==1||after.dev!==before.dev||after.ino!==before.ino||
   (after.mode&0o077)!==0||after.uid!==process.getuid?.())return null;
  const bytes=Buffer.alloc(4097),n=readSync(fd,bytes,0,bytes.length,null);
  return n<=4096?JSON.parse(bytes.subarray(0,n).toString('utf8')):null;
 }finally{closeSync(fd)}
}

export function readSecondPilotApproval(env,preflight,now=Date.now()){
 if(env.RIHLA_WHOLE_SOL_LIVE_WEB!=='1'||preflight.approvedRunId!==SECOND_RUN||
  !isAbsolute(env.RIHLA_REFERENCE_PILOT_DIR??'')||!isAbsolute(env.RIHLA_USAGE_DB??''))return null;
 try{
  const directory=realpathSync(env.RIHLA_REFERENCE_PILOT_DIR),info=statSync(directory);
  if(!info.isDirectory()||(info.mode&0o077)!==0||info.uid!==process.getuid?.())return null;
  const r=localReceipt(join(directory,SECOND_RUN+'.approval.json'));
  if(r?.version!==1||r.scope!=='one_live_open_search_from_operator_web'||r.runId!==SECOND_RUN||
   r.requestId!==SECOND_ID||r.model!=='gpt-6.2-sol'||r.requestFingerprint!==preflight.requestFingerprint||
   typeof r.decisionRef!=='string'||!/^Sentinel_[a-f0-9]{32}$/.test(r.decisionRef)||
   r.usageDatabase!==env.RIHLA_USAGE_DB||!Number.isSafeInteger(r.approvedAt)||!Number.isSafeInteger(r.expiresAt)||
   r.approvedAt>now||r.expiresAt<=now||r.expiresAt-r.approvedAt>3600000)return null;
  return {decisionRef:r.decisionRef,expiresAt:r.expiresAt};
 }catch{return null}
}

function dedicatedDirectory(directory,test){
 const db='CAL03.usage.sqlite',run=CALIBRATION_RUN;
 const files=new Set([run+(test?'.test.json':'.approval.json'),run+'.claim.json',run+'.json',
  db,db+'-wal',db+'-shm',db+'-journal']);
 const trips=run+(test?'.trips-test':'.trips-operator');
 return readdirSync(directory).every(name=>{
  const info=lstatSync(join(directory,name));
  if(info.uid!==process.getuid?.())return false;
  if(name===trips)return info.isDirectory()&&(info.mode&0o077)===0;
  return files.has(name)&&info.isFile()&&info.nlink===1;
 });
}
function matchesDecision(r,test){
 if(typeof r.decisionRef!=='string')return false;
 return test?r.decisionRef==='test':/^CAL03_Sentinel_[a-f0-9]{32}$/.test(r.decisionRef);
}
// Server-side record of a new, external owner decision. The test transport
// can only read a different rehearsal receipt, with no live decision reference.
function calibrationReceipt(env,preflight,fetcher,now){
 const test=fetcher!==globalThis.fetch;
 if(!liveCalibration(env)||preflight.approvedRunId!==CALIBRATION_RUN||
   env.RIHLA_REFERENCE_PILOT!=='1'||env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS!=='1'||
   env.RIHLA_OPENAI_DAILY_LIMIT!=='1'||(test?env[REHEARSAL]!==fetcher:env[REHEARSAL]!==undefined))return null;
 try{
  const directory=realpathSync(env.RIHLA_REFERENCE_PILOT_DIR),info=statSync(directory);
  if(directory!==env.RIHLA_REFERENCE_PILOT_DIR||!info.isDirectory()||(info.mode&0o077)!==0||
    info.uid!==process.getuid?.()||env.RIHLA_USAGE_DB!==join(directory,'CAL03.usage.sqlite'))return null;
  if(!dedicatedDirectory(directory,test))return null;
  const r=localReceipt(join(directory,CALIBRATION_RUN+(test?'.test.json':'.approval.json')));
  if(r?.version!==1||r.scope!==(test?'cal03_injected_test':'cal03_one_paid_web_search_plan')||
    r.runId!==CALIBRATION_RUN||r.requestId!==CALIBRATION_ID||r.model!=='gpt-6.2-sol'||
    r.requestFingerprint!==preflight.requestFingerprint||r.timeoutMs!==preflight.plan.settings.timeoutMs||
    r.attempts!==1||r.usageDatabase!==env.RIHLA_USAGE_DB||!Number.isSafeInteger(r.approvedAt)||
    !Number.isSafeInteger(r.expiresAt)||r.approvedAt>now||r.expiresAt<=r.approvedAt||r.expiresAt-r.approvedAt>3600000||
    !matchesDecision(r,test))return null;
  return {decisionRef:r.decisionRef,expiresAt:r.expiresAt};
 }catch{return null}
}

export function calibrationApproval(env,preflight,fetcher,now=Date.now()){
 const record=calibrationReceipt(env,preflight,fetcher,now);
 return record?.expiresAt>now&&preflight.configuration.keyConfigured?record:null;
}
export function expiredCalibrationReceipt(env,preflight,fetcher,now=Date.now()){
 const record=calibrationReceipt(env,preflight,fetcher,now);
 return record?.expiresAt<=now?record:null;
}
