// Live authority is external, operator-only, and never constructed from a
// web request. File belongs to the local operator and is not a signature.
import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {fail} from './reference-general-rehearsal-record.mjs';
import {dailyLimit,usagePath} from './provider-usage.mjs';

const invalid=()=>fail('GENERAL_OPERATOR_APPROVAL_REQUIRED');
function privateOwned(info){
 return (info.mode&0o077)===0&&(typeof process.getuid!=='function'||info.uid===process.getuid());
}
export function readGeneralOperatorApproval(directory){
 try{
  if(!isAbsolute(directory)||realpathSync(directory)!==directory)throw invalid();
  const dir=lstatSync(directory),path=join(directory,'general-operator-approval.json');
  if(!dir.isDirectory()||!privateOwned(dir))throw invalid();
  const before=lstatSync(path);
  if(!before.isFile()||before.nlink!==1||!privateOwned(before)||before.size>65536)throw invalid();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
   const after=fstatSync(fd);
   if(!after.isFile()||after.nlink!==1||!privateOwned(after)||after.ino!==before.ino||after.dev!==before.dev||after.size>65536)throw invalid();
   const buffer=Buffer.alloc(65537),length=readSync(fd,buffer,0,buffer.length,null);
   if(length>65536)throw invalid();
   return JSON.parse(buffer.subarray(0,length).toString('utf8'));
  }finally{closeSync(fd)}
 }catch{throw invalid()}
}
export function liveGeneralOperatorConfiguration(directory,env,model){
 if(env.RIHLA_GENERAL_OPERATOR_LIVE!=='1'||typeof env.OPENAI_API_KEY!=='string'||!env.OPENAI_API_KEY.trim()||env.OPENAI_API_KEY==='synthetic-only'||
  env.RIHLA_PLAN_MODEL!==model||!dailyLimit('openai',env)||usagePath(env)!==join(directory,'general-operator-usage.sqlite'))throw invalid();
 return readGeneralOperatorApproval(directory);
}

// Never follow a pre-existing usage/operations database symlink or point
// at the old CAL ledgers. Create the file privately before SQLite opens it.
function privateMeterFile(path,optional=false){
 try{
  const info=lstatSync(path);
  if(!info.isFile()||info.nlink!==1||!privateOwned(info))throw invalid();
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  if(!optional)closeSync(openSync(path,'wx',0o600));
 }
}
export function prepareGeneralOperatorMeters(directory){
 for(const name of ['general-operator-usage.sqlite','general-operator-operations.sqlite']){
  const path=join(directory,name);
  privateMeterFile(path);
  for(const suffix of ['-wal','-shm','-journal'])privateMeterFile(path+suffix,true);
 }
}
