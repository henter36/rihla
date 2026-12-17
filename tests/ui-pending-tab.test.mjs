import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pendingTab} from '../mobile/ui/pending-tab.cjs';

const token='rihla-fixture-'+'1'.repeat(48);
const health={fixture:true,generationStrategy:'unified_fixture'};
const open=()=>pendingTab('http://localhost:8788',token,health);
const sample=JSON.stringify({destination:'مدريد',requestId:'test-id',v:1});
function setup(t){
  const values=new Map();
  globalThis.window={sessionStorage:{
    setItem:(key,value)=>values.set(key,value),
    getItem:key=>values.get(key)??null,
    removeItem:key=>values.delete(key),
  }};
  t.after(()=>{delete globalThis.window});
  return values;
}
test('tab recovery is restricted to the temporary unified fixture',t=>{
  assert.equal(open(),null);
  setup(t);
  assert.equal(pendingTab('a',token,{...health,fixture:false}),null);
  assert.equal(pendingTab('a',token,{...health,generationStrategy:'legacy'}),null);
  // #607: the dated synthetic host keeps its attempt across a reload too.
  assert.notEqual(pendingTab('a',token,{...health,generationStrategy:'reference_model'}),null);
  assert.equal(pendingTab('a','preview',health),null);
});
test('encrypted pending record survives a reload only with the same credentials and server',async t=>{
  const values=setup(t);
  await open().save(sample);
  assert.equal(values.size,1);
  const [[key,value]]=values;
  for(const secret of ['مدريد','test-id',token])assert.ok(!(key+value).includes(secret));
  const restored=open();
  assert.equal(await restored.read(),sample);
  assert.equal(await pendingTab('another',token,health).read(),null);
  const other=pendingTab('http://localhost:8788',token.replaceAll('1','2'),health);
  assert.equal(await other.read(),null);
  await other.save(sample);
  assert.equal(values.size,2);
  restored.clear();
  assert.equal(await open().read(),null);
  assert.equal(await other.read(),sample);
});
test('rejects corrupt ciphertext and avoids reviving a cleared or superseded write',async t=>{
  const values=setup(t), tab=open();
  await tab.save(sample);
  const [[key,value]]=values;
  const bytes=JSON.parse(value);
  bytes[0]^=1;
  for(const bad of [JSON.stringify(bytes),'[','null','[]']){
    values.set(key,bad);
    assert.equal(await open().read(),null);
  }
  const first=tab.save(sample);
  tab.clear();
  assert.equal(await first,false);
  assert.equal(values.size,0);
  await Promise.all([tab.save('old'),tab.save('latest')]);
  assert.equal(await tab.read(),'latest');
});
test('inaccessible session storage does not disable in-memory use',async t=>{
  setup(t);
  Object.defineProperty(window,'sessionStorage',{get(){throw new Error('disabled')}});
  const tab=open();
  assert.equal(await tab.save(sample),true);
  assert.equal(await tab.read(),null);
  tab.clear();
});
test('quota failure removes the old tab copy instead of restoring a different request',async t=>{
  setup(t);
  const tab=open();
  await tab.save('old');
  window.sessionStorage.setItem=()=>{throw new Error('full')};
  assert.equal(await tab.save('new'),true);
  assert.equal(await open().read(),null);
});
