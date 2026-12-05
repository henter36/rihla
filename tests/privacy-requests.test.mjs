import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializePrivacyRequests,privacyRequestsAccess} from '../server/privacy-requests.mjs';
const now=Date.parse('2027-01-01T08:00:00Z');
test('privacy receipts survive reopen, isolate owners and reject duplicate open requests',t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-privacy-')),path=join(dir,'privacy.sqlite'),connections=[];
 const open=owner=>{
  const db=new DatabaseSync(path);
  connections.push(db);
  initializePrivacyRequests(db);
  return privacyRequestsAccess(db,owner,{clock:()=>now});
 };
 t.after(()=>{
  for(const db of connections){db.close()}
  rmSync(dir,{recursive:true,force:true});
 });
 const a=open('owner_A'),other=open('owner_A'),b=open('owner_B');
 const received=a.receivePrivacyRequest({kind:'export',confirm:true});
 assert.deepEqual(received,{id:received.id,kind:'export',status:'received',createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString(),note:null});
 assert.throws(()=>other.receivePrivacyRequest({kind:'export',confirm:true}),{code:'PRIVACY_REQUEST_ALREADY_OPEN',status:409});
 assert.deepEqual(b.listPrivacyRequests(),[]);
 const deletion=a.receivePrivacyRequest({kind:'delete',confirm:true});
 assert.equal(deletion.status,'received');
 const own=b.receivePrivacyRequest({kind:'export',confirm:true});
 assert.notEqual(own.id,received.id);
 const restored=open('owner_A').listPrivacyRequests();
 assert.equal(restored.length,2);
 assert.ok(restored.some(r=>r.id===received.id));
 assert.ok(restored.some(r=>r.id===deletion.id));
 assert.ok(restored.every(r=>r.status==='received'&&r.note===null));
 assert.deepEqual(b.listPrivacyRequests(),[own]);
 for(const input of [{kind:'export',confirm:false},{kind:'unknown',confirm:true},{kind:'delete',confirm:true,ownerId:'owner_B'},{kind:'delete',confirm:true,note:'secret'},null]){
  assert.throws(()=>a.receivePrivacyRequest(input),{code:'PRIVACY_REQUEST_INVALID',status:400});
 }
 assert.equal(a.listPrivacyRequests().length,2);
});
test('privacy intake rejects absent owner and invalid server clock without storing requests',t=>{
 const db=new DatabaseSync(':memory:');
 t.after(()=>db.close());
 initializePrivacyRequests(db);
 assert.throws(()=>privacyRequestsAccess(db,''),{code:'PRIVACY_OWNER_REQUIRED'});
 const access=privacyRequestsAccess(db,'owner_A',{clock:()=>NaN});
 assert.throws(()=>access.receivePrivacyRequest({kind:'delete',confirm:true}),{code:'PRIVACY_CLOCK_INVALID'});
 assert.deepEqual(access.listPrivacyRequests(),[]);
});
