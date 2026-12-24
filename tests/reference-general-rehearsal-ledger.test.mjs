import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,chmodSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {referenceWholeInput} from '../server/reference-whole-input.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';
import {referencePlanRequestBody} from '../server/providers.mjs';
import {openGeneralCalibrationRehearsalLedger} from '../server/reference-general-rehearsal-ledger.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='owner-test',other='other-test',now=()=>1700000000000;
const open=(dir,reopen=false)=>openGeneralCalibrationRehearsalLedger(dir,{testOnly:true,reopen,clock:now});
function sandbox(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-general-ledger-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 return dir;
}
function preview(session,patch={}){
 const {requestId,runId}=session;
 const input={requestId,origin:'الرياض',destination:'مسقط',startDate:'2027-05-01',endDate:'2027-05-04',
  travelers:{adults:2,children:0},planning:{zone:'Asia/Muscat'},...patch};
 const {tripDays,ownedAppointments,modelInput}=referenceWholeInput({...input,consent:true});
 const {task,strategy,version,fingerprint,...definition}=referenceWholeTaskDefinition();
 const requestBody=referencePlanRequestBody({...modelInput,ownedAppointments},{...definition,tripDays},'synthetic-rehearsal-model');
 return {mode:'rehearsal',requestId,runId,input,inputFingerprint:jsonHash(input),
  taskIdentity:{task,strategy,version,fingerprint},requestBody,requestFingerprint:jsonHash(requestBody),
  contractGaps:[],status:'preview',dispatchApproved:false,networkExecuted:false};
}
function bind(snapshot){
 return {requestId:snapshot.requestId,runId:snapshot.runId,inputFingerprint:snapshot.inputFingerprint,
  requestFingerprint:snapshot.requestFingerprint,snapshotFingerprint:jsonHash(snapshot)};
}
function start(access){
 const session=access.createSession(),snapshot=preview(session);
 access.lockSnapshot(snapshot);
 const receipt=access.receipt(session.requestId,bind(snapshot)).receipt;
 return {session,snapshot,receipt};
}
test('a free rehearsal receipt, immutable final request and exact synthetic response survive restart and double click',t=>{
 const dir=sandbox(t);
 let ledger=open(dir);
 const a=ledger.forOwner(owner),{session,snapshot,receipt}=start(a);
 const {requestId}=session;
 assert.equal(a.lockSnapshot(structuredClone(snapshot)).status,'rehearsal_receipted');
 assert.deepEqual(a.receipt(requestId,bind(snapshot)).receipt,receipt);
 const claim=a.claim(requestId,receipt.receiptId);
 assert.equal(claim.claimed,true);
 assert.equal(claim.dispatchApproved,false);
 const response={id:'synthetic-result',output:[{kind:'fixture',content:'original bytes'}]};
 const completed=a.complete(requestId,receipt.receiptId,claim.claimToken,response);
 assert.equal(completed.status,'completed');
 assert.deepEqual(completed.result,{origin:'injected_rehearsal',response});
 response.output[0].content='mutated caller';
 ledger.close();
 ledger=open(dir,true);
 t.after(()=>ledger.close());
 const resumed=ledger.forOwner(owner);
 assert.deepEqual(resumed.recover(requestId),completed);
 assert.deepEqual(resumed.claim(requestId,receipt.receiptId),{...completed,claimed:false});
 assert.equal(Object.hasOwn(resumed.recover(requestId),'claimToken'),false);
 assert.deepEqual(resumed.complete(requestId,receipt.receiptId,claim.claimToken,completed.result.response),completed);
 assert.throws(()=>resumed.complete(requestId,receipt.receiptId,claim.claimToken,response),{code:'REHEARSAL_LEDGER_CONFLICT'});
});
test('interrupted claim is an unknown outcome after restart; second process cannot claim it again',t=>{
 const dir=sandbox(t),one=open(dir);
 const a=one.forOwner(owner),{session,receipt}=start(a);
 const two=open(dir,true);
 const b=two.forOwner(owner);
 const c=a.claim(session.requestId,receipt.receiptId);
 assert.equal(c.claimed,true);
 assert.deepEqual(b.claim(session.requestId,receipt.receiptId),{...b.recover(session.requestId),claimed:false});
 one.close();two.close();
 const restarted=open(dir,true);
 t.after(()=>restarted.close());
 const read=restarted.forOwner(owner),unknown=read.recover(session.requestId);
 assert.equal(unknown.status,'unknown_outcome');
 assert.equal(unknown.result,null);
 assert.equal(read.claim(session.requestId,receipt.receiptId).claimed,false);
 assert.equal(Object.hasOwn(unknown,'claimToken'),false);
 // The original trusted claimant can finish; a guessed token cannot.
 assert.throws(()=>read.complete(session.requestId,receipt.receiptId,receipt.receiptId,{ok:true}));
 assert.equal(read.complete(session.requestId,receipt.receiptId,c.claimToken,{ok:true}).status,'completed');
});
test('owner isolation, mismatched receipt, immutable input and task fingerprint are enforced',t=>{
 const ledger=open(sandbox(t));t.after(()=>ledger.close());
 const a=ledger.forOwner(owner),b=ledger.forOwner(other);
 const {session,snapshot,receipt}=start(a);
 const second=start(a),foreign=start(b);
 assert.notEqual(session.requestId,second.session.requestId);
 assert.notEqual(session.runId,second.session.runId);
 assert.notEqual(receipt.receiptId,second.receipt.receiptId);
 assert.throws(()=>b.recover(session.requestId),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>b.lockSnapshot(snapshot),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>b.claim(session.requestId,receipt.receiptId),{code:'REHEARSAL_SESSION_NOT_FOUND'});
 assert.throws(()=>a.claim(session.requestId,foreign.receipt.receiptId),{code:'REHEARSAL_LEDGER_CONFLICT'});
 assert.throws(()=>a.receipt(session.requestId,bind(second.snapshot)),{code:'REHEARSAL_LEDGER_CONFLICT'});
 assert.throws(()=>a.lockSnapshot(preview(session,{destination:'دبي'})),{code:'REHEARSAL_LEDGER_CONFLICT'});
 const edited=structuredClone(snapshot);
 edited.requestBody.instructions='tampered';
 edited.requestFingerprint=jsonHash(edited.requestBody);
 assert.throws(()=>a.lockSnapshot(edited),{code:'REHEARSAL_SNAPSHOT_INVALID'});
 const unbound={...snapshot,runId:second.session.runId};
 assert.throws(()=>a.lockSnapshot(unbound),{code:'REHEARSAL_SNAPSHOT_INVALID'});
 assert.throws(()=>a.lockSnapshot({...snapshot,dispatchApproved:true}),{code:'REHEARSAL_SNAPSHOT_INVALID'});
 assert.throws(()=>a.lockSnapshot({...snapshot,networkExecuted:true}),{code:'REHEARSAL_SNAPSHOT_INVALID'});
});
test('a missing contract never locks the input or issues a receipt; a corrected preview can lock',t=>{
 const ledger=open(sandbox(t));t.after(()=>ledger.close());
 const a=ledger.forOwner(owner),session=a.createSession(),snapshot=preview(session);
 delete snapshot.input.origin;
 snapshot.inputFingerprint=jsonHash(snapshot.input);
 Object.assign(snapshot,{requestBody:null,requestFingerprint:null,contractGaps:['ORIGIN_UNRESOLVED_V3'],status:'needs_contract'});
 assert.throws(()=>a.lockSnapshot(snapshot),{code:'REHEARSAL_LEDGER_CONFLICT'});
 assert.equal(a.recover(session.requestId).snapshot,null);
 assert.throws(()=>a.receipt(session.requestId,bind(snapshot)),{code:'REHEARSAL_LEDGER_CONFLICT'});
 assert.throws(()=>a.claim(session.requestId,session.runId),{code:'REHEARSAL_LEDGER_CONFLICT'});
 assert.equal(a.lockSnapshot(preview(session)).status,'preview_locked');
});
test('private file, explicit free scope and database identity are mandatory; existing records are never reinitialized',t=>{
 const dir=sandbox(t);
 assert.throws(()=>openGeneralCalibrationRehearsalLedger(dir),{code:'REHEARSAL_LEDGER_TEST_ONLY'});
 chmodSync(dir,0o755);
 assert.throws(()=>open(dir),{code:'REHEARSAL_LEDGER_PRIVATE_FILE_REQUIRED'});
 chmodSync(dir,0o700);
 const path=join(dir,'general-rehearsal.sqlite');
 writeFileSync(path,'foreign',{mode:0o600});
 assert.throws(()=>open(dir),{code:'EEXIST'});
 assert.throws(()=>open(dir,true));
 rmSync(path);
 const target=join(dir,'foreign.sqlite');
 const external=new DatabaseSync(target);external.close();
 chmodSync(target,0o600);
 symlinkSync(target,path);
 assert.throws(()=>open(dir,true),{code:'REHEARSAL_LEDGER_PRIVATE_FILE_REQUIRED'});
 rmSync(path);
 const db=open(dir);db.close();
 chmodSync(path,0o644);
 assert.throws(()=>open(dir,true),{code:'REHEARSAL_LEDGER_PRIVATE_FILE_REQUIRED'});
});
test('stored bytes are fingerprint checked rather than silently replaced',t=>{
 const dir=sandbox(t),ledger=open(dir),a=ledger.forOwner(owner),{session,receipt}=start(a);
 const first=a.claim(session.requestId,receipt.receiptId);
 a.complete(session.requestId,receipt.receiptId,first.claimToken,{original:true});
 ledger.close();
 const db=new DatabaseSync(join(dir,'general-rehearsal.sqlite'));
 db.prepare('UPDATE general_rehearsals SET result=? WHERE request_id=?').run('{"substituted":true}',session.requestId);
 db.close();
 const reopened=open(dir,true);t.after(()=>reopened.close());
 assert.throws(()=>reopened.forOwner(owner).recover(session.requestId),{code:'REHEARSAL_LEDGER_CORRUPT'});
});


test('two independent Node processes contend for exactly one persisted rehearsal claim',async t=>{
 const dir=sandbox(t),ledger=open(dir),a=ledger.forOwner(owner),{session,receipt}=start(a);
 ledger.close();
 const code=`import {openGeneralCalibrationRehearsalLedger as open} from '${new URL('../server/reference-general-rehearsal-ledger.mjs',import.meta.url).href}';
 const [directory,owner,requestId,receiptId]=process.argv.slice(1);
 const ledger=open(directory,{testOnly:true,reopen:true});
 try{const claimed=ledger.forOwner(owner).claim(requestId,receiptId);
  console.log(JSON.stringify({status:claimed.status,claimed:claimed.claimed,token:Object.hasOwn(claimed,'claimToken')}));
 }finally{ledger.close()}`;
 const run=()=>promisify(execFile)(process.execPath,['--input-type=module','--eval',code,dir,owner,session.requestId,receipt.receiptId]);
 const outcomes=(await Promise.all([run(),run()])).map(({stdout})=>JSON.parse(stdout));
 assert.equal(outcomes.filter(x=>x.claimed&&x.token&&x.status==='claimed').length,1);
 assert.equal(outcomes.filter(x=>!x.claimed&&!x.token&&x.status==='unknown_outcome').length,1);
 const reopened=open(dir,true);t.after(()=>reopened.close());
 assert.equal(reopened.forOwner(owner).recover(session.requestId).status,'unknown_outcome');
});
