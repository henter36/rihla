import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {encryptFixtureBackup,decryptFixtureBackup} from '../server/privacy-backup-crypto.mjs';
test('streaming backup AEAD rejects tampering, wrong key and wrong identity without publishing plaintext',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-backup-crypto-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const plain=join(dir,'source'),cipher=join(dir,'cipher'),second=join(dir,'second'),out=join(dir,'out');
 const data=Buffer.alloc(150003,0x41),options={key:Buffer.alloc(32,7),id:'backup-A',createdAt:1234};
 writeFileSync(plain,data,{mode:0o600});
 encryptFixtureBackup(plain,cipher,options);
 encryptFixtureBackup(plain,second,options);
 assert.notDeepEqual(readFileSync(cipher),readFileSync(second));
 assert.equal(statSync(cipher).mode&0o777,0o600);
 for(const bad of [{...options,key:Buffer.alloc(32,8)},{...options,id:'backup-B'},{...options,createdAt:1235}]){
  assert.throws(()=>decryptFixtureBackup(cipher,out,bad),{code:'PRIVACY_BACKUP_AUTH_FAILED'});
  assert.equal(existsSync(out),false);
 }
 decryptFixtureBackup(cipher,out,options);
 assert.deepEqual(readFileSync(out),data);
 assert.throws(()=>decryptFixtureBackup(cipher,out,options),{code:'EEXIST'});
 assert.deepEqual(readFileSync(out),data);
 const corrupted=readFileSync(cipher);corrupted[70000]^=1;
 writeFileSync(cipher,corrupted);
 const rejected=join(dir,'rejected');
 assert.throws(()=>decryptFixtureBackup(cipher,rejected,options),{code:'PRIVACY_BACKUP_AUTH_FAILED'});
 assert.equal(existsSync(rejected),false);
});
