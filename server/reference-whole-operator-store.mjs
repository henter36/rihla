// Optional durable ledger for the fixed public operator pilot only. The
// ordinary fixture and all operator session credentials remain temporary.
import {closeSync,lstatSync,mkdirSync,openSync} from 'node:fs';
import {join} from 'node:path';
import {wholePilotDirectory} from './reference-whole-pilot-artifacts.mjs';
import {selectWholePilot} from './reference-whole-pilot-selection.mjs';

const invalid=()=>Object.assign(new Error('REFERENCE_WHOLE_OPERATOR_STORE_INVALID'),{code:'REFERENCE_WHOLE_OPERATOR_STORE_INVALID'});
function ownedPrivate(info){
 return (typeof process.getuid!=='function'||info.uid===process.getuid())&&(info.mode&0o077)===0;
}
function inspect(path,optional=false){
 let info;
 try{info=lstatSync(path)}catch(error){
  if(optional&&error.code==='ENOENT'){return null}
  throw error;
 }
 return info;
}
function checkFile(path){
 const info=inspect(path,true);
 if(info&&(!info.isFile()||info.nlink!==1||!ownedPrivate(info)))throw invalid();
}
export function wholeOperatorTripPath(env,{testTransport,readOnly=false}){
 if(env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS===undefined||env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS==='0')return null;
 if(env.RIHLA_REFERENCE_PILOT_DURABLE_TRIPS!=='1')throw invalid();
 const root=wholePilotDirectory(env),{runId}=selectWholePilot(env);
 // Fixed names only; a rehearsal cannot read a live operator's ledger.
 const directory=join(root,runId+(testTransport?'.trips-test':'.trips-operator'));
 if(!readOnly){
  try{mkdirSync(directory,{mode:0o700})}catch(error){if(error.code!=='EEXIST')throw error}
 }
 const info=inspect(directory);
 if(!info.isDirectory()||!ownedPrivate(info))throw invalid();
 const path=join(directory,'owned.sqlite');
 for(const candidate of [path,path+'-journal',path+'-wal',path+'-shm'])checkFile(candidate);
 if(readOnly){inspect(path);return path}
 try{closeSync(openSync(path,'ax',0o600))}catch(error){if(error.code!=='EEXIST')throw error}
 checkFile(path);
 return path;
}
