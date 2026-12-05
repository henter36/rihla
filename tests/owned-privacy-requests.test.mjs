import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openOwnedStore} from '../server/owned-store.mjs';

test('owned store privacy receipt is scoped to authenticated owner and does not delete data',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-owned-privacy-')),path=join(dir,'owned.sqlite'),stores=[];
 const open=ownerId=>{
  const store=openOwnedStore(path,{ownerId,clock:()=>Date.parse('2027-01-01T08:00:00Z')});
  stores.push(store);
  return store;
 };
 t.after(()=>{
  for(const store of stores){store.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const a=open('owner_A'),b=open('owner_B');
 const profile=a.replacePreferences({...a.getPreferences(),interests:['nature']});
 const request=a.receivePrivacyRequest({kind:'delete',confirm:true});
 assert.equal(request.status,'received');
 assert.deepEqual(a.getPreferences(),profile);
 assert.deepEqual(b.listPrivacyRequests(),[]);
 assert.deepEqual(open('owner_A').listPrivacyRequests(),[request]);
 assert.throws(()=>open('owner_A').receivePrivacyRequest({kind:'delete',confirm:true}),{code:'PRIVACY_REQUEST_ALREADY_OPEN'});
 assert.throws(()=>b.receivePrivacyRequest({kind:'export',confirm:true,ownerId:'owner_A'}),{code:'PRIVACY_REQUEST_INVALID'});
 assert.equal(b.receivePrivacyRequest({kind:'delete',confirm:true}).status,'received');
 assert.deepEqual(a.listPrivacyRequests(),[request]);
});
