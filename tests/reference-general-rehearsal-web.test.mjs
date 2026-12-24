import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {createGeneralRehearsalWebServer as open} from '../server/reference-general-rehearsal-web.mjs';
import {openGeneralCalibrationRehearsalLedger as ledger} from '../server/reference-general-rehearsal-ledger.mjs';

const model='synthetic-only',owners=['test-owner-a','test-owner-b'];
const root=new URL('../server/fixtures/general-calibration/',import.meta.url);
const profiles=readdirSync(root).filter(x=>x.endsWith('.json')).map(x=>JSON.parse(readFileSync(new URL(x,root),'utf8')));
const free={origin:'المنامة',destination:'مسقط وصور',startDate:'2027-05-01',endDate:'2027-05-04',
 travelers:{adults:2,children:0},planning:{zone:'Asia/Muscat'},travelerScenario:{returnCity:'دبي',preferences:'طلب حر — اختبار مستقل'}};
function sandbox(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-general-web-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
function inputs(){return [...profiles.map(p=>p.input),free]}
function fixtures(forms){
 return Object.fromEntries(forms.map((input,i)=>{
  const v=buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model,runId:randomUUID()});
  // These are transport fixtures, NOT generated or validated itineraries.
  return [v.requestFingerprint,{type:'synthetic_transport_fixture',caseIndex:i,requestFingerprint:v.requestFingerprint}];
 }));
}
function client(base,token){
 return async(path,method='GET',body)=>{
  const res=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},
   ...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:res.status,data:await res.json()};
 };
}
async function call(c,path,method,body,expected=200){
 const out=await c(path,method,body);assert.equal(out.status,expected,JSON.stringify(out));return out.data;
}
function inspect(dir,owner,id){
 const db=ledger(dir,{testOnly:true,reopen:true});
 try{return db.forOwner(owner).recover(id)}finally{db.close()}
}
test('authenticated loopback HTTP: ten untouched cases and a free edited form use unique receipts, same-owner retry and recovery',async t=>{
 const directory=sandbox(t),forms=inputs(),syntheticResponses=fixtures(forms);
 let host=open({directory,testOnly:true,model,owners,syntheticResponses});
 t.after(()=>host.close());
 let base=await host.listen(),a=client(base,host.accounts[0].token),b=client(base,host.accounts[1].token);
 assert.equal(forms.length,11);
 const prior=[],ids=new Set(),runs=new Set(),receipts=new Set();
 for(const [i,form] of forms.entries()){
  const session=await call(a,'/rehearsal/sessions','POST',undefined,201);
  ids.add(session.requestId);runs.add(session.runId);
  const input={...form,requestId:session.requestId};
  const early={...input,destination:'different draft before final edit'};
  const before=await call(a,'/rehearsal/preview','POST',{input:early});
  const last=await call(a,'/rehearsal/preview','POST',{input});
  assert.notEqual(before.inputFingerprint,last.inputFingerprint);
  assert.equal(last.contractGaps.length,0);
  assert.equal(last.taskIdentity.version,4);
  assert.equal(inspect(directory,owners[0],session.requestId).snapshot,null);
  await call(a,'/rehearsal/finalize','POST',{input,binding:before.binding},409);
  await call(b,'/rehearsal/finalize','POST',{input,binding:last.binding},404);
  const reordered=Object.fromEntries(Object.entries(input).reverse());
  const locked=await call(a,'/rehearsal/finalize','POST',{input:reordered,binding:last.binding});
  assert.equal(locked.locked,true);
  const data=inspect(directory,owners[0],session.requestId).snapshot;
  assert.deepEqual(data.input,input);
  const request=JSON.parse(data.requestBody.input);
  assert.equal(request.origin,input.origin??null);
  assert.equal(request.destination,input.destination);
  assert.deepEqual(request.travelerScenario,input.travelerScenario);
  const command={requestId:session.requestId,binding:locked.binding};
  const [one,two]=await Promise.all([call(a,'/rehearsal/run','POST',command),call(a,'/rehearsal/run','POST',command)]);
  assert.deepEqual(one,two);
  assert.equal(one.status,'completed');assert.equal(one.result.response.caseIndex,i);
  assert.equal(one.result.response.requestFingerprint,last.requestFingerprint);
  assert.equal(one.networkExecuted,false);assert.equal(one.dispatchApproved,false);
  assert.deepEqual(one.review,{status:'transport_only',canSave:false,canApprove:false,canSaveDraft:false});
  await call(a,'/rehearsal/trips','POST',{...command,intent:'draft'},409);
  assert.equal(one.receipt.scope,'single_offline_rehearsal');receipts.add(one.receipt.receiptId);
  await call(b,'/rehearsal/sessions/'+session.requestId,'GET',undefined,404);
  assert.deepEqual(await call(a,'/rehearsal/sessions/'+session.requestId),one);
  prior.push({command,one});
 }
 assert.equal(ids.size,11);assert.equal(runs.size,11);assert.equal(receipts.size,11);
 await host.close();
 // The same provisioned test principals get new session tokens after restart;
 // there is no traveler screen or ownerId override in the HTTP protocol.
 host=open({directory,testOnly:true,reopen:true,model:'changed',owners,syntheticResponses:{}});
 base=await host.listen();a=client(base,host.accounts[0].token);b=client(base,host.accounts[1].token);
 for(const {command,one} of prior){
  assert.deepEqual(await call(a,'/rehearsal/sessions/'+command.requestId),one);
  assert.deepEqual(await call(a,'/rehearsal/run','POST',command),one);
  await call(b,'/rehearsal/run','POST',command,404);
 }
});
test('no trusted fixture for the exact body: no receipt/claim; HTTP cannot configure identity or response',async t=>{
 const directory=sandbox(t),host=open({directory,testOnly:true,model,owners,syntheticResponses:{}});
 t.after(()=>host.close());
 const base=await host.listen(),a=client(base,host.accounts[0].token),unauth=client(base);
 await call(unauth,'/rehearsal/sessions','POST',undefined,401);
 const session=await call(a,'/rehearsal/sessions','POST',undefined,201),input={...free,requestId:session.requestId};
 await call(a,'/rehearsal/preview','POST',{input,ownerId:owners[1]},400);
 const v=await call(a,'/rehearsal/preview','POST',{input});
 const locked=await call(a,'/rehearsal/finalize','POST',{input,binding:v.binding});
 const command={requestId:session.requestId,binding:locked.binding};
 await call(a,'/rehearsal/run','POST',{...command,syntheticResponse:{fake:true}},400);
 const noFixture=await call(a,'/rehearsal/run','POST',command,409);
 assert.equal(noFixture.error,'REHEARSAL_SYNTHETIC_FIXTURE_MISSING');
 const recovered=inspect(directory,owners[0],session.requestId);
 assert.equal(recovered.status,'preview_locked');
 assert.equal(recovered.receipt,null);assert.equal(recovered.timing.claimedAt,null);
});
