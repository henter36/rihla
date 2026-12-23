// Private operator-side record. The record references consent obtained out of
// band; it is not a signature or a substitute for that consent.
import {closeSync,constants,fstatSync,lstatSync,openSync,readdirSync,readSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {homedir} from 'node:os';
import {CALIBRATION_DECISION_URL} from './reference-whole-calibration-cases.mjs';
import {calibrationStorage,liveCalibration,REHEARSAL,SECOND_ID,SECOND_RUN} from './reference-whole-pilot-selection.mjs';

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

function dedicatedDirectory(directory,test,storage){
 const {usageName:db,runId:run}=storage;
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
function caseDirectory(directory,test,storage){
 return test||storage.number==='03'||directory===join(realpathSync(homedir()),storage.directoryName);
}
function matchesDecision(r,test,storage){
 if(typeof r.decisionRef!=='string')return false;
 if(test)return r.decisionRef==='test';
 return r.decisionRef.startsWith(storage.decisionPrefix)&&/^[a-f0-9]{32}$/.test(r.decisionRef.slice(storage.decisionPrefix.length))&&
  (storage.number==='03'||r.decisionURL===CALIBRATION_DECISION_URL);
}
// Server-side record of a new, external owner decision. The test transport
// can only read a different rehearsal receipt, with no live decision reference.
function calibrationReceipt(env,preflight,fetcher,now){
 const test=fetcher!==globalThis.fetch,storage=calibrationStorage(preflight.approvedRunId);
 if(!storage||!liveCalibration(env)||env.RIHLA_WHOLE_PILOT_RUN!==storage.runId||
   env.RIHLA_REFERENCE_PILOT!=='1'||env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS!=='1'||
   env.RIHLA_OPENAI_DAILY_LIMIT!=='1'||(test?env[REHEARSAL]!==fetcher:env[REHEARSAL]!==undefined))return null;
 try{
  const directory=realpathSync(env.RIHLA_REFERENCE_PILOT_DIR),info=statSync(directory);
  if(directory!==env.RIHLA_REFERENCE_PILOT_DIR||!info.isDirectory()||(info.mode&0o077)!==0||
    info.uid!==process.getuid?.()||env.RIHLA_USAGE_DB!==join(directory,storage.usageName))return null;
  if(!caseDirectory(directory,test,storage)||!dedicatedDirectory(directory,test,storage))return null;
  const r=localReceipt(join(directory,storage.runId+(test?'.test.json':'.approval.json')));
  if(r?.version!==1||r.scope!==(test?storage.testScope:storage.liveScope)||
    r.runId!==storage.runId||r.requestId!==storage.requestId||r.model!=='gpt-6.2-sol'||
    r.requestFingerprint!==preflight.requestFingerprint||r.timeoutMs!==preflight.plan.settings.timeoutMs||
    r.attempts!==1||r.usageDatabase!==env.RIHLA_USAGE_DB||!Number.isSafeInteger(r.approvedAt)||
    !Number.isSafeInteger(r.expiresAt)||r.approvedAt>now||r.expiresAt<=r.approvedAt||r.expiresAt-r.approvedAt>3600000||
    !matchesDecision(r,test,storage))return null;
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
