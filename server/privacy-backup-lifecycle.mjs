// Trusted offline lifecycle for synthetic SQLite backups. No production
// storage/KMS, live database replacement or remote copy assumed.
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdirSync,lstatSync,realpathSync,openSync,closeSync,readSync,writeFileSync,readFileSync,fsyncSync,unlinkSync,readdirSync,mkdtempSync,rmSync,linkSync,constants} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {sanitizeFixtureBackup,PRIVATE_BACKUP_MAX_MS} from './privacy-restore.mjs';
import {encryptFixtureBackup,decryptFixtureBackup} from './privacy-backup-crypto.mjs';
const fail=code=>Object.assign(Error(code),{code});
const validId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const time=x=>Number.isSafeInteger(x)&&x>=0&&x<=8640000000000000;
function directory(path){
 const s=lstatSync(path);
 if(!s.isDirectory()||s.isSymbolicLink()){throw fail('PRIVACY_BACKUP_DIRECTORY_INVALID')}
 return realpathSync(path);
}
function regular(path){
 const s=lstatSync(path);
 if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1){throw fail('PRIVACY_BACKUP_FILE_INVALID')}
 return s;
}
function syncFile(path){
 const fd=openSync(path,'r');
 try{fsyncSync(fd)}finally{closeSync(fd)}
}
function fileDigest(path){
 regular(path);
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW),hash=createHash('sha256'),buf=Buffer.alloc(65536);
 let size=0;
 try{
  for(;;){
   const n=readSync(fd,buf,0,buf.length,null);
   if(!n){break}
   hash.update(buf.subarray(0,n));size+=n;
  }
  return {sha256:hash.digest('hex'),size};
 }finally{closeSync(fd)}
}
const sign=(key,entry)=>createHmac('sha256',key).update('rihla-backup-manifest-v2\0'+JSON.stringify(entry)).digest('hex');
function verifyManifest(raw,id,key){
 const {mac,...entry}=raw??{};
 if(Object.keys(entry).length!==5||entry.version!==2||entry.id!==id||!time(entry.createdAt)||!Number.isSafeInteger(entry.size)||entry.size<=0||!/^[a-f0-9]{64}$/.test(entry.sha256??'')||!/^[a-f0-9]{64}$/.test(mac??'')){throw fail('PRIVACY_BACKUP_MANIFEST_INVALID')}
 if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(sign(key,entry),'hex'))){throw fail('PRIVACY_BACKUP_MANIFEST_INVALID')}
 return entry;
}
function sameDigest(entry,digest){return entry.sha256===digest.sha256&&entry.size===digest.size}
function clockTime(clock){const at=clock();if(!time(at)){throw fail('PRIVACY_BACKUP_CLOCK_INVALID')}return at}
function available(path){
 try{lstatSync(path)}catch(e){if(e.code==='ENOENT'){return true}throw e}
 return false;
}
function removeIfPresent(path){if(!available(path)){regular(path);unlinkSync(path)}}
export function openFixtureBackups(root,{livePath,journalPath,key,clock=Date.now}={}){
 if(!Buffer.isBuffer(key)||key.length!==32||typeof root!=='string'||!root||typeof livePath!=='string'||typeof journalPath!=='string'){throw fail('PRIVACY_BACKUP_CONFIG_INVALID')}
 const live=realpathSync(livePath),journal=realpathSync(journalPath);
 if(live===journal){throw fail('PRIVACY_BACKUP_CONFIG_INVALID')}
 if(available(root)){mkdirSync(root,{mode:0o700})}
 const dir=directory(root);
 if([live,journal].some(p=>p===dir||dirname(p)===dir||p.startsWith(dir+'/'))){throw fail('PRIVACY_BACKUP_MUST_BE_SEPARATE')}
 const secret=Buffer.from(key);
 const paths=id=>{
  if(!validId(id)){throw fail('PRIVACY_BACKUP_ID_INVALID')}
  return {data:join(dir,id+'.enc'),manifest:join(dir,id+'.json')};
 };
 function read(id){
  const {manifest}=paths(id);
  if(regular(manifest).size>4096){throw fail('PRIVACY_BACKUP_MANIFEST_INVALID')}
  return verifyManifest(JSON.parse(readFileSync(manifest,'utf8')),id,secret);
 }
 function inventory(){
  const ids=new Set();
  for(const name of readdirSync(dir)){
   const dot=name.lastIndexOf('.'),id=name.slice(0,dot),extension=name.slice(dot);
   if(!validId(id)||!['.json','.enc'].includes(extension)){throw fail('PRIVACY_BACKUP_INVENTORY_INVALID')}
   ids.add(id);
  }
  return [...ids].map(id=>{
   const p=paths(id);
   // Interrupted creation is not restorable. Report it explicitly rather
   // than trusting filesystem timestamps as the backup's creation time.
   if(available(p.manifest)||available(p.data)){throw fail('PRIVACY_BACKUP_INCOMPLETE')}
   return read(id);
  });
 }
 return Object.freeze({
  create(){
   const at=clockTime(clock),id=randomUUID(),p=paths(id);
   const work=mkdtempSync(join(dirname(live),'.rihla-backup-work-')),plain=join(work,'snapshot.sqlite');
   let db;
   try{
    db=new DatabaseSync(live);
    db.exec('PRAGMA busy_timeout=5000');
    closeSync(openSync(plain,'wx',0o600));
    db.prepare('VACUUM INTO ?').run(plain);
    encryptFixtureBackup(plain,p.data,{key:secret,id,createdAt:at});
    const entry={version:2,id,createdAt:at,...fileDigest(p.data)};
    writeFileSync(p.manifest,JSON.stringify({...entry,mac:sign(secret,entry)}),{flag:'wx',mode:0o600});
    syncFile(p.manifest);syncFile(dir);
    return entry;
   }catch(e){removeIfPresent(p.manifest);removeIfPresent(p.data);throw e}
   finally{db?.close();rmSync(work,{recursive:true,force:true})}
  },
  list(){return inventory()},
  prune(){
   const at=clockTime(clock),entries=inventory();
   if(entries.some(e=>e.createdAt>at)){throw fail('PRIVACY_BACKUP_CLOCK_INVALID')}
   let removed=0;
   for(const entry of entries){
    if(at-entry.createdAt<PRIVATE_BACKUP_MAX_MS){continue}
    const p=paths(entry.id);
    regular(p.data);unlinkSync(p.data);unlinkSync(p.manifest);removed++;
   }
   syncFile(dir);
   return removed;
  },
  stage(id,destination){
   const at=clockTime(clock),entry=read(id),p=paths(id);
   if(entry.createdAt>at||at-entry.createdAt>=PRIVATE_BACKUP_MAX_MS){throw fail('PRIVACY_BACKUP_AGE_INVALID')}
   if(typeof destination!=='string'||!destination||!available(destination)){throw fail('PRIVACY_BACKUP_STAGE_EXISTS')}
   const parent=directory(dirname(resolve(destination)));
   const staged=join(parent,resolve(destination).split('/').at(-1));
   if(parent===dir||parent.startsWith(dir+'/')||staged===live||staged===journal){throw fail('PRIVACY_BACKUP_STAGE_INVALID')}
   if(!sameDigest(entry,fileDigest(p.data))){throw fail('PRIVACY_BACKUP_DIGEST_MISMATCH')}
   const work=mkdtempSync(join(parent,'.rihla-restore-work-')),plain=join(work,'snapshot.sqlite');
   try{
    decryptFixtureBackup(p.data,plain,{key:secret,id,createdAt:entry.createdAt});
    const result=sanitizeFixtureBackup(plain,{backupCreatedAt:entry.createdAt,now:at,journalPath:journal,key:secret});
    syncFile(plain);
    // Publish only a fully authenticated, sanitized file, never overwrite.
    linkSync(plain,staged);syncFile(parent);
    return result;
   }finally{rmSync(work,{recursive:true,force:true})}
  },
  close(){secret.fill(0)}
 });
}
