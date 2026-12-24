// Private write-ahead response copy, independent of SQLite. The transport
// supplies exact response bytes before JSON parsing, review or usage writes.
import {closeSync,constants,fsyncSync,fstatSync,lstatSync,openSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fail,hashText,uuid} from './reference-general-rehearsal-record.mjs';

const invalid=()=>fail('GENERAL_OPERATOR_ARCHIVE_INVALID');
const privateFile=info=>info.isFile()&&info.nlink===1&&(info.mode&0o077)===0&&(typeof process.getuid!=='function'||info.uid===process.getuid());
function archivePath(directory,receipt){
 if(!uuid(receipt?.receiptId)||!['single_live_general_request','single_operator_test_request'].includes(receipt.scope))throw invalid();
 return join(directory,'general-operator-response-'+receipt.scope+'-'+receipt.receiptId+'.json');
}
function readPrivate(path){
 let before;
 try{before=lstatSync(path)}catch(error){
  if(error.code==='ENOENT')return null;
  throw error;
 }
 if(!privateFile(before))throw invalid();
 const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
 try{
  const after=fstatSync(fd);
  if(!privateFile(after)||before.ino!==after.ino||before.dev!==after.dev)throw invalid();
  return JSON.parse(readFileSync(fd,'utf8'));
 }finally{closeSync(fd)}
}
function validate(value,receipt){
 if(value?.version!==1||value.receiptId!==receipt.receiptId||value.scope!==receipt.scope||
  value.requestFingerprint!==receipt.binding.requestFingerprint||!Number.isSafeInteger(value.receivedAt)||value.receivedAt<receipt.issuedAt||
  value.httpStatus!==null&&(!Number.isInteger(value.httpStatus)||value.httpStatus<100||value.httpStatus>599)||
  value.providerRequestId!==null&&!/^req_[A-Za-z0-9_-]{1,128}$/.test(value.providerRequestId)||
  typeof value.bodyBase64!=='string')throw invalid();
 const bytes=Buffer.from(value.bodyBase64,'base64');
 if(bytes.toString('base64')!==value.bodyBase64||hashText(bytes)!==value.bodySha256)throw invalid();
 return {...value,bytes};
}
function syncDirectory(directory){
 const fd=openSync(directory,constants.O_RDONLY);
 try{fsyncSync(fd)}finally{closeSync(fd)}
}
function atomicWrite(directory,path,value){
 const temp=path+'.'+randomUUID()+'.tmp';
 const fd=openSync(temp,'wx',0o600);
 try{
  try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd)}finally{closeSync(fd)}
  // Only the durable claimant writes this receipt. Recovery never writes.
  // Rename publishes only the complete, fsynced original.
  renameSync(temp,path);syncDirectory(directory);
 }catch(error){
  // The rename removes the temporary path on success. On failure retain
  // the original error even if cleanup also fails; never throw in finally.
  try{rmSync(temp,{force:true})}catch(cleanupError){
   throw new AggregateError([error,cleanupError],'GENERAL_OPERATOR_ARCHIVE_CLEANUP_FAILED');
  }
  throw error;
 }
}
export function openGeneralOperatorArchive(directory){
 function read(receipt){
  const value=readPrivate(archivePath(directory,receipt));
  return value===null?null:validate(value,receipt);
 }
 function write(receipt,bytes,{httpStatus=null,providerRequestId=null,receivedAt}){
  if(!Buffer.isBuffer(bytes))throw invalid();
  const value={version:1,receiptId:receipt.receiptId,scope:receipt.scope,requestFingerprint:receipt.binding.requestFingerprint,
   receivedAt,httpStatus,providerRequestId,bodySha256:hashText(bytes),bodyBase64:bytes.toString('base64')};
  validate(value,receipt);
  const previous=read(receipt);
  if(previous){
   if(previous.bodySha256!==value.bodySha256||previous.httpStatus!==httpStatus||previous.providerRequestId!==providerRequestId)throw invalid();
   return previous;
  }
  atomicWrite(directory,archivePath(directory,receipt),value);
  return read(receipt);
 }
 return Object.freeze({read,write});
}
export function archivedOperatorResponse(archive){
 if(!archive||archive.httpStatus!==null&&(archive.httpStatus<200||archive.httpStatus>=300))return null;
 try{
  const raw=JSON.parse(archive.bytes.toString('utf8'));
  return raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:null;
 }catch{return null}
}
