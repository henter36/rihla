import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openOwnedStore} from '../server/owned-store.mjs';
import {openStore} from '../server/store.mjs';
import {createServer} from '../server/index.mjs';
import {normalizeTravelerPreferences} from '../server/traveler-preferences.mjs';
import {assertCurrentResponse,assertSchema} from './contract-response-check.mjs';
import pm from '../mobile/ui/prefs-model.cjs';

const legacy={revision:1,pace:null,maxWalkKm:null,travelers:null,spendLevel:null,interests:[],halalOnly:null,prayerAware:null,excludedPlaceIds:[]};
const homeBase={city:'Riyadh',country:'Saudi Arabia',airport:'RUH',hasCar:true};
test('legacy preference records normalize without migration and optional home base is validated',()=>{
 assert.equal(normalizeTravelerPreferences(legacy).homeBase,null);
 assert.deepEqual(normalizeTravelerPreferences({...legacy,homeBase:{...homeBase,city:' Riyadh '}}).homeBase,homeBase);
 for(const value of [{city:' '},{city:'Riyadh',airport:'ruh'},{city:'Riyadh',hasCar:1},{city:'Riyadh',latitude:24.7},{city:'Riyadh',country:null},{city:'Riyadh',address:'Street'}]){
  assert.throws(()=>normalizeTravelerPreferences({...legacy,homeBase:value}),{code:'PREFERENCES_INPUT_INVALID'});
 }
});
test('owner preferences preserve home base on older-client replacement and clear explicitly',t=>{
 const root=mkdtempSync(join(tmpdir(),'rihla-home-')),path=join(root,'db.sqlite');
 const a=openOwnedStore(path,{ownerId:'A'}),b=openOwnedStore(path,{ownerId:'B'}),db=new DatabaseSync(path);
 t.after(()=>{db.close();b.close();a.close();rmSync(root,{recursive:true,force:true})});
 db.prepare('INSERT INTO owned_preferences VALUES(?,?,?)').run('A',1,JSON.stringify(legacy));
 assert.equal(a.getPreferences().homeBase,null);
 const saved=a.replacePreferences({...a.getPreferences(),homeBase});
 assert.equal(saved.revision,2);assert.deepEqual(b.getPreferences().homeBase,null);
 const oldClient={...saved};delete oldClient.homeBase;
 const updated=a.replacePreferences({...oldClient,pace:'relaxed'});
 assert.deepEqual(updated.homeBase,homeBase);
 assert.throws(()=>a.replacePreferences(oldClient),{code:'PREFERENCES_REVISION_CONFLICT'});
 const receipt=a.generatePrivacyExport({kind:'export',confirm:true}),exported=a.readPrivacyExport(receipt.id);
 assertSchema('PrivacyExport',exported);assert.deepEqual(exported.preferences.homeBase,homeBase);
 assert.equal(a.replacePreferences({...updated,homeBase:null}).homeBase,null);
});
test('existing preferences endpoint and mobile model round trip home base',async t=>{
 const store=openStore(':memory:'),token='synthetic-home-base-token-1234',server=createServer({store,token,env:{},fetcher:async()=>{throw Error('unexpected network')}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(async()=>{await new Promise(resolve=>server.close(resolve));store.close()});
 const url='http://127.0.0.1:'+server.address().port+'/me/preferences';
 const request=async(method,body)=>{
  const response=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal(response.status,200);return response.json();
 };
 const initial=await request('GET');assert.equal(initial.homeBase,null);
 const updated=await request('PUT',pm.applyEdit(initial,'homeBase',homeBase));
 assertCurrentResponse('updatePreferences',200,updated);assert.deepEqual(updated.homeBase,homeBase);
 const after=await request('GET');assert.deepEqual(after.homeBase,homeBase);
 const cleared=await request('PUT',pm.applyEdit(after,'homeBase',null));assert.equal(cleared.homeBase,null);
});
