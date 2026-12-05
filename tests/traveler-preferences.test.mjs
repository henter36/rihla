import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {assertCurrentResponse} from './contract-response-check.mjs';
test('owned profile CAS across connections and owners; persisted across reopen',t=>{
  const dir=mkdtempSync(join(tmpdir(),'rihla-preferences-')),path=join(dir,'owned.sqlite'),opened=[];
  const open=ownerId=>{const s=openOwnedStore(path,{ownerId});opened.push(s);return s};
  t.after(()=>{
   for(const s of opened){
    s.close();
   }
   rmSync(dir,{recursive:true,force:true});
  });
  const a=open('account_A'),other=open('account_A'),b=open('account_B');
  const initial=a.getPreferences();assert.equal(initial.revision,0);assert.equal(initial.travelers,null);
  assert.equal(a.replacePreferences({...initial,interests:['nature'],halalOnly:true}).revision,1);
  assert.throws(()=>other.replacePreferences(initial),{code:'PREFERENCES_REVISION_CONFLICT'});
  assert.deepEqual(b.getPreferences(),initial);
  const saved=open('account_A').getPreferences();assert.deepEqual(saved.interests,['nature']);assert.equal(saved.halalOnly,true);
  assert.throws(()=>a.replacePreferences({...saved,interests:['unsupported']}),{code:'PREFERENCES_INPUT_INVALID'});
  assert.throws(()=>a.replacePreferences({...saved,ownerId:'account_B'}),{code:'PREFERENCES_INPUT_INVALID'});
  assert.deepEqual(a.getPreferences(),saved);
});
test('HTTP complete replacement and stale rejection; no trip changes',async()=>{
  const store=openStore(':memory:');const token='synthetic-preferences-token';
  const server=createServer({store,token,env:{},fetcher:async()=>{throw Error('no network')}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const req=async(method,path,data,status=200,auth=true)=>{
    const r=await fetch(origin+path,{method,headers:{...(auth?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(data!==undefined?{body:JSON.stringify(data)}:{})});
    assert.equal(r.status,status,path);return r.json();
  };
  try{
    const trip={id:'trip',revision:1,days:[],routes:[]};store.create(trip);
    const initial=await req('GET','/me/preferences');assertCurrentResponse('readPreferences',200,initial);
    const updated=await req('PUT','/me/preferences',{...initial,pace:'relaxed',interests:['history'],maxWalkKm:5,travelers:{adults:2,children:1}});
    assertCurrentResponse('updatePreferences',200,updated);assert.equal(updated.revision,1);
    assert.equal((await req('GET','/me/preferences')).pace,'relaxed');
    await req('PUT','/me/preferences',initial,409);
    await req('PUT','/me/preferences',{revision:1},400);
    await req('GET','/me/preferences',undefined,401,false);
    assert.deepEqual(store.get('trip'),trip);
  }finally{await new Promise(r=>server.close(r));store.close()}
});
