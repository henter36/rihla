import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fork,spawnSync} from 'node:child_process';
import {existsSync,readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {browserCheck} from './helpers/dated-chromium.mjs';

const chrome=['/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(path=>
 existsSync(path)&&spawnSync(path,['--version'],{timeout:5000,stdio:'ignore'}).status===0);
const entry=new URL('../scripts/dated-restart-fixture.mjs',import.meta.url);
const {draft,save}=JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-dated-destination.json',import.meta.url),'utf8'));
const root='/unified-dated-destination-fixture';

// Load the actual shared client in an isolated minimal web export. This is
// browser transport coverage, not a substitute for the rendered Expo screen.
function webExport(dir){
 const web=join(dir,'export');
 mkdirSync(join(web,'assets'),{recursive:true});
 const scripts=['whole-source','pending-tab','api-source'].map(name=>{
  const source=readFileSync(new URL('../mobile/ui/'+name+'.cjs',import.meta.url),'utf8');
  return "modules['./"+name+".cjs']=(()=>{const module={exports:{}};\n"+source+"\nreturn module.exports})();";
 });
 const js=["const modules={}; const require=name=>modules[name];",...scripts,
  "globalThis.createApiSource=modules['./api-source.cjs'].createApiSource;"].join('\n');
 writeFileSync(join(web,'assets','client.js'),js);
 writeFileSync(join(web,'index.html'),'<meta charset="utf-8"><script src="/assets/client.js"></script>');
 writeFileSync(join(web,'private.json'),'{}');
 return web;
}
async function withHost(mode,dir,web,check){
 const child=fork(entry,[mode,dir,'--web',web],{execArgv:[],timeout:60000});
 const exit=once(child,'exit');
 try{
  const [{port,token}]=await Promise.race([once(child,'message'),exit.then(()=>[{}])]);
  assert.ok(Number.isInteger(port));
  await check('http://127.0.0.1:'+port,token);
 }finally{
  if(child.connected){child.disconnect()}
  const [code]=await exit;
  assert.equal(code,0);
 }
}
function folder(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-web-host-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
test('web export and protected API share one origin and do not expose adjacent files',async t=>{
 const dir=folder(t),web=webExport(dir);
 await withHost('--create',dir,web,async(base,token)=>{
  const index=await fetch(base+'/');
  assert.equal(index.status,200);
  assert.ok(!(await index.text()).includes(token));
  const asset=await fetch(base+'/assets/client.js');
  assert.equal(asset.status,200);
  assert.ok(!(await asset.text()).includes(token));
  assert.equal((await fetch(base+'/private.json')).status,401);
  assert.equal((await fetch(base+root+'/trips')).status,401);
  const headers={Authorization:'Bearer '+token};
  assert.equal((await fetch(base+'/private.json',{headers})).status,404);
 });
});
async function connect(open,evaluate,token){
 await open();
 const result=await evaluate(`(async()=>{
  const health=await (await fetch('/health')).json();
  globalThis.api=createApiSource({base:location.origin,token:${JSON.stringify(token)},health});
  return [health.generationStrategy,await api.get('/trips'),await api.get('/me/trips')];
 })()`);
 assert.deepEqual(result,['dated_fixture',[],{trips:[]}]);
}
test('Chromium loads the real API client, recovers a preview after reload, saves and reopens after host restart',
 {skip:!chrome&&process.env.GITHUB_ACTIONS!=='true'},async t=>{
  assert.ok(chrome);
  const dir=folder(t),web=webExport(dir),expected={...draft,status:'saved'};
  await withHost('--create',dir,web,(base,token)=>browserCheck(chrome,dir,base,async(open,evaluate)=>{
   await connect(open,evaluate,token);
   assert.deepEqual(await evaluate(`api.post('${root}/requests',{requestId:'${draft.requestId}'})`),draft);
   await connect(open,evaluate,token);
   assert.deepEqual(await evaluate(`api.get('${root}/requests/${draft.requestId}')`),draft);
   assert.deepEqual(await evaluate(`api.post('${root}/save',${JSON.stringify(save)})`),expected);
  }));
  await withHost('--reopen',dir,web,(base,token)=>browserCheck(chrome,dir,base,async(open,evaluate)=>{
   await connect(open,evaluate,token);
   const {trips}=await evaluate(`api.get('${root}/trips')`);
   assert.equal(trips.length,1);
   assert.equal(trips[0].id,draft.tripId);
   assert.deepEqual(await evaluate(`api.get('${root}/trips/${trips[0].id}')`),expected);
  }));
 });
