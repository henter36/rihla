// Streaming authenticated encryption for synthetic backup files.
// Plain SQLite snapshots must only be staged on a private encrypted volume
// in production. No production KMS or durable key storage is provided.
import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {openSync,closeSync,readSync,writeSync,fsyncSync,fstatSync,constants,unlinkSync} from 'node:fs';
const HEADER=12,TAG=16,CHUNK=65536;
const fail=code=>Object.assign(Error(code),{code});
function derived(key){
 if(!Buffer.isBuffer(key)||key.length!==32){throw fail('PRIVACY_BACKUP_KEY_INVALID')}
 return Buffer.from(hkdfSync('sha256',key,Buffer.from('rihla-backup-v2'),'aes-256-gcm',32));
}
const aad=(id,createdAt)=>Buffer.from(JSON.stringify(['rihla-backup-v2',id,createdAt]));
function writeAll(fd,buffer){
 let offset=0;
 while(offset<buffer.length){
  const count=writeSync(fd,buffer,offset,buffer.length-offset);
  if(count<=0){throw fail('PRIVACY_BACKUP_WRITE_FAILED')}
  offset+=count;
 }
}
function readExactly(fd,buffer,position){
 let offset=0;
 while(offset<buffer.length){
  const count=readSync(fd,buffer,offset,buffer.length-offset,position+offset);
  if(count<=0){throw fail('PRIVACY_BACKUP_CIPHERTEXT_INVALID')}
  offset+=count;
 }
}
function cipherContext(src,size,secret,{id,createdAt,decrypt}){
 const nonce=decrypt?Buffer.alloc(HEADER):randomBytes(HEADER);
 if(decrypt){
  if(size<=HEADER+TAG){throw fail('PRIVACY_BACKUP_CIPHERTEXT_INVALID')}
  readExactly(src,nonce,0);
 }
 const cipher=decrypt?createDecipheriv('aes-256-gcm',secret,nonce):createCipheriv('aes-256-gcm',secret,nonce);
 cipher.setAAD(aad(id,createdAt));
 return {cipher,nonce,end:decrypt?size-TAG:size};
}
function copyChunks(src,dst,cipher,start,end){
 const buf=Buffer.alloc(CHUNK);
 try{
  for(let pos=start;pos<end;){
   const n=Math.min(CHUNK,end-pos),chunk=buf.subarray(0,n);
   readExactly(src,chunk,pos);writeAll(dst,cipher.update(chunk));pos+=n;
  }
 }finally{buf.fill(0)}
}
function finishCipher(src,dst,cipher,end,decrypt){
 if(decrypt){
  const tag=Buffer.alloc(TAG);
  readExactly(src,tag,end);cipher.setAuthTag(tag);
 }
 let final;
 try{final=cipher.final()}catch{throw fail('PRIVACY_BACKUP_AUTH_FAILED')}
 writeAll(dst,final);
 if(!decrypt){writeAll(dst,cipher.getAuthTag())}
}
function writeTransformed(src,output,context,decrypt){
 const dst=openSync(output,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{
  const {cipher,nonce,end}=context;
  if(!decrypt){writeAll(dst,nonce)}
  copyChunks(src,dst,cipher,decrypt?HEADER:0,end);
  finishCipher(src,dst,cipher,end,decrypt);
  fsyncSync(dst);
 }catch(e){
  unlinkSync(output);
  throw e;
 }finally{closeSync(dst)}
}
function transform(input,output,options){
 const secret=derived(options.key);
 let src;
 try{
  src=openSync(input,constants.O_RDONLY|constants.O_NOFOLLOW);
  const stat=fstatSync(src);
  if(!stat.isFile()||stat.nlink!==1){throw fail('PRIVACY_BACKUP_FILE_INVALID')}
  const context=cipherContext(src,stat.size,secret,options);
  writeTransformed(src,output,context,options.decrypt);
 }finally{
  if(src!==undefined){closeSync(src)}
  secret.fill(0);
 }
}
export function encryptFixtureBackup(input,output,options){return transform(input,output,{...options,decrypt:false})}
export function decryptFixtureBackup(input,output,options){return transform(input,output,{...options,decrypt:true})}
