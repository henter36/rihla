import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createSupportFixture} from '../server/support-fixture.mjs';
test('browser module parses as JavaScript',()=>{
 const check=(args,input)=>execFileSync(process.execPath,['--check',...args],{input,stdio:['pipe','pipe','pipe']});
 assert.doesNotThrow(()=>check([fileURLToPath(new URL('../admin/support.mjs',import.meta.url))]));
 // The check bites: a syntax error fails the child process.
 assert.throws(()=>check(['--input-type=module','-'],'export const x = ;'),{status:1});
});
test('support console assets have restrictive headers and no embedded credentials; identity comes from session',async t=>{
 const f=createSupportFixture({clock:()=>100000});
 t.after(async()=>{if(f.server.listening)await new Promise(r=>f.server.close(r));f.cleanup()});
 f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 const base='http://127.0.0.1:'+f.server.address().port;
 for(const path of ['/admin/','/admin/support.css','/admin/support.mjs']){
  const r=await fetch(base+path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  const text=await r.text();assert.ok(!Object.values(f.accounts).some(a=>text.includes(a.token)));
  if(path==='/admin/')assert.match(text,/dir="rtl"/);
  if(path.endsWith('.mjs')){assert.ok(!text.includes('innerHTML'));assert.ok(!text.includes('localStorage'));assert.ok(!text.includes('sessionStorage'))}
 }
 assert.equal((await fetch(base+'/admin/unknown')).status,404);
 assert.equal((await fetch(base+'/support/me')).status,401);
 const r=await fetch(base+'/support/me',{headers:{Authorization:'Bearer '+f.accounts.library.token,'X-Role':'support'}});
 assert.deepEqual(await r.json(),{id:f.accounts.library.id,roles:['library']});
});
