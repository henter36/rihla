import test from 'node:test';
import assert from 'node:assert/strict';
import {pendingTab} from '../mobile/ui/pending-tab.cjs';

const base='http://127.0.0.1:8788';
const health={fixture:true,generationStrategy:'reference_model',providerResponses:'synthetic',referenceWholeJourneyVersion:2};
const token='rihla-fixture-'+'a1'.repeat(32);
const legacy=token.slice(0,-16);

test('whole fixture resumes a request in the same tab only for the original host and session',async t=>{
  const slots=new Map();
  const sessionStorage={getItem:key=>slots.get(key),setItem:(key,value)=>slots.set(key,value),removeItem:key=>slots.delete(key)};
  globalThis.window={sessionStorage};
  t.after(()=>{delete globalThis.window});
  const open=(key=token,host=base)=>pendingTab(host,key,health);
  const tab=open();
  assert.ok(tab);
  const text=JSON.stringify({destination:'مدريد',requestId:'11111111-1111-4111-8111-111111111111'});
  assert.equal(await tab.save(text),true);
  assert.equal(slots.size,1);
  const stored=JSON.stringify([...slots]);
  assert.ok(!stored.includes(token) && !stored.includes('مدريد') && !stored.includes('11111111-'));
  assert.equal(await open(token.replace(/1$/,'2')).read(),null);
  assert.equal(await open(token,'http://localhost:8788').read(),null);
  const restored=open();
  assert.equal(await restored.read(),text);
  restored.clear();
  assert.equal(await open().read(),null);
  assert.equal(slots.size,0);
});

test('64 hex credentials stay scoped to the synthetic whole host',t=>{
  globalThis.window={};
  t.after(()=>{delete globalThis.window});
  for(const key of Object.keys(health)){
    assert.equal(pendingTab(base,token,{...health,[key]:undefined}),null);
  }
  for(const patch of [{fixture:false},{generationStrategy:'unified_fixture'},{providerResponses:'live'},{referenceWholeJourneyVersion:3}]){
    assert.equal(pendingTab(base,token,{...health,...patch}),null);
  }
  for(const invalid of [legacy,token.slice(1),token+'a',token.slice(0,-1)+'g']){
    assert.equal(pendingTab(base,invalid,health),null);
  }
  for(const generationStrategy of ['reference_model','unified_fixture']){
    assert.ok(pendingTab(base,legacy,{fixture:true,generationStrategy}));
  }
});
