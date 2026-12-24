import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openGeneralCalibrationRehearsalAccess as open} from '../server/reference-general-rehearsal-access.mjs';
import {openGeneralCalibrationRehearsalLedger as openLedger} from '../server/reference-general-rehearsal-ledger.mjs';

const model='synthetic-only',owner='trusted-owner',unowned='another-owner';
const raw={type:'synthetic_fixture',output:[{content:'original synthetic response'}]};
function sandbox(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-general-access-')));
 t.after(()=>rmSync(dir,{force:true,recursive:true}));
 return dir;
}
function access(dir,options={}){
 return open(dir,{testOnly:true,model,syntheticResponse:raw,...options});
}
function form(session,patch={}){
 return {requestId:session.requestId,origin:'الرياض',destination:'مسقط',startDate:'2027-05-01',endDate:'2027-05-04',
  travelers:{adults:2,children:0},planning:{zone:'Asia/Muscat'},...patch};
}
function noAuthority(view){
 assert.equal(view.mode,'rehearsal');
 assert.equal(view.dispatchApproved,false);
 assert.equal(view.networkExecuted,false);
 assert.equal(view.inputFingerprint,view.binding?.inputFingerprint??null);
 assert.equal(view.requestFingerprint,view.binding?.requestFingerprint??null);
 for(const key of ['snapshot','requestBody','input','claimToken','claimed','ownerId'])assert.ok(!Object.hasOwn(view,key),key);
}
function inspect(dir,requestId){
 const ledger=openLedger(dir,{testOnly:true,reopen:true});
 try{return ledger.forOwner(owner).recover(requestId)}finally{ledger.close()}
}
test('the actual edited form alone is pinned, then one synthetic result survives restart and a lost reply',t=>{
 const dir=sandbox(t);
 let db=access(dir),a=db.forOwner(owner);
 const s=a.createSession(),before=form(s),provisional=a.preview(before);
 assert.equal(provisional.status,'preview');
 assert.equal(provisional.locked,false);
 assert.equal(inspect(dir,s.requestId).snapshot,null);
 const edited={...before,destination:'نزوى',travelerScenario:{
  preferences:'الجبل الأخضر',totalBudget:{amount:4200,currency:'SAR'},
  arrival:{earliest:'2027-05-01T12:00:00+04:00',latest:'2027-05-01T13:00:00+04:00'}}};
 const preview=a.preview(edited);
 assert.notEqual(preview.binding.requestFingerprint,provisional.binding.requestFingerprint);
 assert.throws(()=>a.finalize(edited,provisional.binding),{code:'REHEARSAL_PREVIEW_STALE'});
 assert.equal(a.recover(s.requestId).status,'session_open');
 const fixed=a.finalize(edited,preview.binding);
 assert.equal(fixed.status,'preview_locked');
 assert.equal(fixed.locked,true);
 assert.deepEqual(fixed.binding,preview.binding);
 assert.deepEqual(a.finalize(structuredClone(edited),preview.binding),fixed);
 assert.throws(()=>a.finalize(before,provisional.binding),{code:'GENERAL_CALIBRATION_INPUT_LOCKED'});
 const stored=inspect(dir,s.requestId).snapshot;
 assert.deepEqual(stored.input,edited);
 const request=JSON.parse(stored.requestBody.input);
 assert.equal(request.destination,'نزوى');
 assert.deepEqual(request.travelerScenario,edited.travelerScenario);
 assert.ok(!Object.hasOwn(request,'profileId')&&!Object.hasOwn(request,'acceptance'));
 assert.throws(()=>a.rehearse(s.requestId,provisional.binding),{code:'REHEARSAL_PREVIEW_STALE'});
 // Drop this reply deliberately. Reopening with a different model and fixture
 // must recover the first immutable request AND result, not compute a new one.
 const completed=a.rehearse(s.requestId,fixed.binding);
 noAuthority(completed);
 assert.equal(completed.status,'completed');
 assert.deepEqual(completed.result,{origin:'injected_rehearsal',response:raw});
 db.close();
 db=access(dir,{reopen:true,model:'different-config',syntheticResponse:{output:'replacement'}});
 t.after(()=>db.close());
 a=db.forOwner(owner);
 assert.deepEqual(a.recover(s.requestId),completed);
 assert.deepEqual(a.preview(edited),completed);
 assert.deepEqual(a.rehearse(s.requestId,fixed.binding),completed);
 assert.equal(inspect(dir,s.requestId).snapshot.requestBody.model,model);
 for(const view of [s,provisional,preview,fixed,completed])noAuthority(view);
});
test('all ten original profiles are treated as actual input, and unsupported snapshots cannot be receipted',t=>{
 const dir=sandbox(t),db=access(dir);t.after(()=>db.close());
 const a=db.forOwner(owner),root=new URL('../server/fixtures/general-calibration/',import.meta.url);
 const files=readdirSync(root).filter(x=>x.endsWith('.json'));
 const requestIds=new Set(),runIds=new Set(),gaps=[];
 assert.equal(files.length,10);
 for(const file of files){
  const profile=JSON.parse(readFileSync(new URL(file,root),'utf8')),s=a.createSession();
  requestIds.add(s.requestId);runIds.add(s.runId);
  const input={...profile.input,requestId:s.requestId};
  const v=a.preview(input),locked=a.finalize(input,v.binding),stored=inspect(dir,s.requestId).snapshot;
  assert.deepEqual(stored.input,input);
  assert.deepEqual(locked.binding,v.binding);
  assert.ok(!Object.hasOwn(stored.input,'profileId')&&!Object.hasOwn(stored.input,'acceptance'));
  noAuthority(locked);
  if(v.status==='needs_contract'){
   gaps.push(file);
   assert.ok(v.contractGaps.length>0);
   assert.equal(stored.requestBody,null);
   assert.equal(locked.receipt,null);
   assert.throws(()=>a.rehearse(s.requestId,locked.binding),{code:'REHEARSAL_LEDGER_CONFLICT'});
   assert.equal(a.recover(s.requestId).status,'needs_contract');
  }else{
   assert.equal(locked.status,'preview_locked');
   assert.deepEqual(JSON.parse(stored.requestBody.input).travelerScenario,input.travelerScenario);
   assert.equal(a.rehearse(s.requestId,locked.binding).status,'completed');
  }
 }
 assert.equal(requestIds.size,10);assert.equal(runIds.size,10);
 assert.equal(gaps.length,9);assert.ok(gaps.includes('CAL-17.json')&&gaps.includes('CAL-18.json'));
});
test('owner binding and preview identity cannot be supplied or switched by a traveler',t=>{
 const dir=sandbox(t),db=access(dir);t.after(()=>db.close());
 const a=db.forOwner(owner),b=db.forOwner(unowned);
 const s=a.createSession(),other=b.createSession(),input=form(s),v=a.preview(input);
 assert.throws(()=>b.recover(s.requestId),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>b.preview(input),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>b.finalize(input,v.binding),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>b.rehearse(s.requestId,v.binding),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>a.finalize(input,{...v.binding,runId:other.runId}),{code:'REHEARSAL_PREVIEW_STALE'});
 assert.throws(()=>a.rehearse(s.requestId,v.binding),{code:'REHEARSAL_PREVIEW_STALE'});
 for(const patch of [{ownerId:unowned},{runId:other.runId},{model:'different'},{profileId:'CAL-09'},
  {requestBody:{input:'replacement'}},{syntheticResponse:{output:'fake'}},{consent:true}]){
  assert.throws(()=>a.preview({...input,...patch}));
 }
 assert.equal(a.recover(s.requestId).status,'session_open');
});
test('a previously claimed but interrupted rehearsal stays unknown; the adapter does not finish or claim again',t=>{
 const dir=sandbox(t),db=access(dir),a=db.forOwner(owner),s=a.createSession(),input=form(s);
 const v=a.finalize(input,a.preview(input).binding);
 db.close();
 const ledger=openLedger(dir,{testOnly:true,reopen:true}),records=ledger.forOwner(owner);
 const {receipt}=records.receipt(s.requestId,v.binding);
 const claimant=records.claim(s.requestId,receipt.receiptId);
 assert.equal(claimant.claimed,true);
 ledger.close();
 const reopened=access(dir,{reopen:true});t.after(()=>reopened.close());
 const b=reopened.forOwner(owner),unknown=b.recover(s.requestId);
 assert.equal(unknown.status,'unknown_outcome');
 assert.equal(unknown.result,null);
 assert.deepEqual(b.rehearse(s.requestId,v.binding),unknown);
 noAuthority(unknown);
});
test('the test-only explicit scope and trusted synthetic JSON fixture are required before opening a database',t=>{
 const dir=sandbox(t);
 assert.throws(()=>open(dir,{model,syntheticResponse:raw}),{code:'REHEARSAL_LEDGER_TEST_ONLY'});
 assert.throws(()=>open(dir,{testOnly:true,syntheticResponse:raw}),{code:'GENERAL_CALIBRATION_MODEL_REQUIRED'});
 assert.throws(()=>open(dir,{testOnly:true,model,syntheticResponse:()=>raw}),{code:'REHEARSAL_SYNTHETIC_FIXTURE_REQUIRED'});
 const db=access(dir);t.after(()=>db.close());
 assert.throws(()=>db.forOwner(''),{code:'REHEARSAL_OWNER_REQUIRED'});
});
