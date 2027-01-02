import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createGeneralOperatorWebServer as open} from '../server/reference-general-rehearsal-web.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {generalSnapshotDuplicateKey} from '../server/reference-general-flexible-identity.mjs';
import {travelerAnswerSnapshot} from '../server/reference-traveler-answer-snapshot.mjs';
import {checkedSnapshot,jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';

const model='gpt-test-only',owner='owner',other='other',now=Date.now();
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const env={RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})};
const input={destination:'مدينة اختبار',startDate:'2027-05-04',endDate:'2027-05-05',travelers:{adults:1,children:0},
 planning:{zone:'Europe/Madrid'},fixedAppointments:[{date:'2027-05-04',title:'موعد محمي',place:'متحف الاختبار',start:600,duration:60}]};
function directory(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-answer-persistence-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
function grant(dir){
 return {grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',model,
  approvedAt:now-10000,expiresAt:now+3600000,maxRequests:8,perRequestMicros:10000000,totalMicros:80000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
}
async function call(base,token,path,body,expected=200){
 const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json();assert.equal(res.status,expected,JSON.stringify(data));return data;
}
async function lock(base,token,form=input){
 const session=await call(base,token,'/general/sessions',{},201),value={...form,requestId:session.requestId};
 const preview=await call(base,token,'/general/preview',{input:value});
 const finalized=await call(base,token,'/general/finalize',{input:value,binding:preview.binding});
 return {requestId:session.requestId,binding:finalized.binding};
}
const place=name=>({name,address:null,city:input.destination,country:null,evidence:[]});
const entry=(title,name,start,end)=>({kind:'activity',title,place:place(name),from:null,to:null,mode:null,start,end,durationMinutes:60,
 description:null,price:null,bookingUrl:null,note:null,evidence:[]});
function nativeAnswer(){
 return {question:null,overview:'Synthetic answer',period:{startDate:input.startDate,endDate:input.endDate,reason:null},
  origin:null,returnCity:null,stops:[{city:input.destination,country:null,zone:'Europe/Madrid',arrivalDate:input.startDate,departureDate:input.endDate}],
  outbound:null,intercity:[],return:null,lodging:[],days:[{date:input.startDate,city:input.destination,zone:'Europe/Madrid',overnightCity:null,
   startPlace:null,endPlace:null,schedule:[entry('موعد محمي','متحف الاختبار','10:00','11:00'),entry('حديقة','الحديقة','13:00','14:00')],
   optionalIdeas:[],note:null}],unresolved:['أسعار غير معروفة'],notes:[]};
}
function raw(){
 return {id:'synthetic-only',status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(nativeAnswer())}]}],
  usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:200,output_tokens_details:{reasoning_tokens:20}}};
}
function baseline(form=input,createdAt=now,selectedModel=model){
 return buildGeneralCalibrationPreview({...form,requestId:randomUUID()},{model:selectedModel,runId:randomUUID(),createdAt});
}
test('new wire snapshot shares only the trusted V4 recovery family; exact authorization stays different',()=>{
 for(const form of [input,{destination:'مدينة اختبار'}]){
  const legacy=baseline(form),native=travelerAnswerSnapshot(legacy);
  assert.notEqual(native.requestFingerprint,legacy.requestFingerprint);
  assert.equal(generalSnapshotDuplicateKey(native),generalSnapshotDuplicateKey(legacy));
  assert.equal(checkedSnapshot(native,{requestId:native.requestId,runId:native.runId}).snapshot.requestFingerprint,native.requestFingerprint);
  assert.notEqual(generalSnapshotDuplicateKey(native),generalSnapshotDuplicateKey(travelerAnswerSnapshot(baseline({...form,destination:'أخرى'}))));
  assert.notEqual(generalSnapshotDuplicateKey(native),generalSnapshotDuplicateKey(travelerAnswerSnapshot(baseline(form,now,'another-model'))));
  const changed=structuredClone(legacy);changed.requestBody.max_tool_calls++;changed.requestFingerprint=jsonHash(changed.requestBody);
  assert.notEqual(generalSnapshotDuplicateKey(native),generalSnapshotDuplicateKey(travelerAnswerSnapshot(changed)));
  const forged={...native,legacyRequestBody:{...native.legacyRequestBody,input:'{}'}};
  assert.equal(generalSnapshotDuplicateKey(forged),null);
  assert.throws(()=>checkedSnapshot(forged,{requestId:forged.requestId,runId:forged.runId}),/REHEARSAL_SNAPSHOT_INVALID/);
 }
 const flexible={destination:'مدينة اختبار'},at=Date.parse('2026-12-25T23:59:00Z');
 assert.equal(generalSnapshotDuplicateKey(travelerAnswerSnapshot(baseline(flexible,at))),
  generalSnapshotDuplicateKey(baseline(flexible,at+120000)));
});
test('actual operator HTTP and owned_trips: native save, protected edit, restart and V4 alias use one receipt and trip',async t=>{
 const dir=directory(t),authorization=grant(dir);let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],
  testTransport:async(body,callbacks)=>{calls++;assert.equal(body.text.format.name,'rihla_traveler_answer_v1');
   const response=raw(),bytes=Buffer.from(JSON.stringify(response,null,2));
   callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response;}};
 let host=open({...options,travelerAnswer:true});t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token,wrong=host.accounts[1].token;
 const command=await lock(base,token);
 const [first,retry]=await Promise.all([call(base,token,'/general/run',command),call(base,token,'/general/run',command)]);
 const state=await call(base,token,'/general/sessions/'+command.requestId);
 assert.equal(first.receipt.receiptId,retry.receipt.receiptId);assert.equal(state.status,'completed');assert.equal(calls,1);
 const original=await call(base,token,'/general/sessions/'+command.requestId+'/result');
 assert.deepEqual(original.response,raw());assert.equal(original.travelerAnswer.view.overview,'Synthetic answer');
 assert.equal(state.review.canSaveDraft,true);assert.equal(state.review.canApprove,false);
 const saveCommand={...command,intent:'draft'};
 const [a,b]=await Promise.all([call(base,token,'/general/trips',saveCommand),call(base,token,'/general/trips',saveCommand)]);
 assert.deepEqual(a,b);const tripId=a.trip.id,path='/general/trips/'+tripId;
 let stored=await call(base,token,path);
 assert.equal(stored.revision,2);assert.equal(stored.view.days[0].schedule[0].start,'10:00');
 const fixed={tripId,baseRevision:2,activityId:'day-1-entry-1',proposedStart:615};
 await call(base,token,'/general/trips/edit-preview',fixed,409);
 const edit={tripId,baseRevision:2,activityId:'day-1-entry-2',proposedStart:795};
 const preview=await call(base,token,'/general/trips/edit-preview',edit);
 const approve={command:edit,previewFingerprint:preview.previewFingerprint};
 const changed=await call(base,token,'/general/trips/edit-approve',approve);
 assert.equal(changed.trip.revision,3);
 assert.deepEqual(await call(base,token,'/general/trips/edit-approve',approve),changed);
 await call(base,wrong,path,undefined,404);
 await host.close();
 host=open({...options,reopen:true,travelerAnswer:false});base=await host.listen();token=host.accounts[0].token;
 stored=await call(base,token,path);assert.equal(stored.revision,3);
 assert.equal(stored.view.days[0].schedule[1].start,'13:15');assert.equal(stored.view.days[0].schedule[1].end,'14:15');
 assert.equal(stored.view.days[0].schedule[0].start,'10:00');assert.equal(stored.view.days[0].schedule[0].end,'11:00');
 const alias=await lock(base,token),recovered=await call(base,token,'/general/run',alias);
 assert.equal(recovered.requestId,command.requestId);assert.equal(recovered.receipt.receiptId,state.receipt.receiptId);assert.equal(calls,1);
 assert.equal(alias.binding.requestFingerprint===command.binding.requestFingerprint,false);
 const savedAlias=await call(base,token,'/general/trips',{requestId:alias.requestId,binding:recovered.binding,intent:'draft'});
 assert.equal(savedAlias.trip.id,tripId);assert.equal(savedAlias.trip.revision,3);
 assert.equal((await call(base,token,'/general/trips')).length,1);
 assert.deepEqual((await call(base,token,'/general/sessions/'+alias.requestId+'/result')).response,raw());
 await host.close();
 const db=new DatabaseSync(join(dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const rows=db.prepare('SELECT body FROM owned_trips WHERE owner_id=?').all(owner);assert.equal(rows.length,1);
  const record=JSON.parse(rows[0].body);assert.equal(record.schemaVersion,6);assert.equal(record.trip.edits.length,1);
  assert.equal(record.trip.archiveSha256.length,64);assert.equal(record.trip.bookingExecuted,false);
  const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(command.requestId).receipt);
  assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,Buffer.from(JSON.stringify(raw(),null,2)));
 }finally{db.close()}
});
test('an omitted fixed appointment still protects its window from new time edits without sealing old saved trips',async t=>{
 const dir=directory(t),answer=nativeAnswer();let calls=0;
 answer.days[0].schedule=[entry('حديقة','الحديقة','11:00','12:00')];
 const response={...raw(),output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]};
 const bytes=Buffer.from(JSON.stringify(response,null,2));
 const options={directory:dir,testOnly:true,model,env,grant:grant(dir),owners:[owner,other],travelerAnswer:true,
  testTransport:async(_body,callbacks)=>{calls++;callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const request=await lock(base,token);
 await call(base,token,'/general/run',request);
 const saved=await call(base,token,'/general/trips',{...request,intent:'draft'});
 const tripId=saved.trip.id,path='/general/trips/'+tripId;
 const stored=await call(base,token,path);
 assert.ok(stored.review.unresolved.some(f=>f.code==='APPOINTMENT_UNRESOLVED'));
 assert.equal(stored.canSaveDraft,true);
 const bad={tripId,baseRevision:2,activityId:'day-1-entry-1',proposedStart:645};
 assert.ok(!stored.choices.some(c=>c.id===bad.activityId&&c.proposedStart===645));
 assert.ok(stored.choices.some(c=>c.id===bad.activityId&&c.proposedStart===675));
 await call(base,token,'/general/trips/edit-preview',bad,409);
 await call(base,token,'/general/trips/edit-approve',{command:bad,previewFingerprint:'0'.repeat(64)},409);
 assert.deepEqual(await call(base,token,path),stored);
 await host.close();
 // Seed a previously accepted edit in its existing format. A later fix
 // must not make the whole trip unreadable; its unresolved appointment
 // is still visible, and moving away from the conflict remains possible.
 const db=new DatabaseSync(join(dir,'general-operator-test.sqlite'));
 try{
  const {body}=db.prepare('SELECT body FROM owned_trips WHERE id=? AND owner_id=?').get(tripId,owner);
  const record=JSON.parse(body),trip=record.trip;
  const fingerprint=jsonHash({owner,tripId,receiptId:trip.receiptId,requestFingerprint:trip.requestFingerprint,
   archiveSha256:trip.archiveSha256,prior:[],command:bad});
  trip.edits=[{baseRevision:2,activityId:bad.activityId,proposedStart:bad.proposedStart,previewFingerprint:fingerprint}];
  trip.revision=3;
  assert.equal(db.prepare('UPDATE owned_trips SET revision=?,body=? WHERE id=? AND owner_id=?').run(3,JSON.stringify(record),tripId,owner).changes,1);
 }finally{db.close()}
 host=open({...options,reopen:true});base=await host.listen();token=host.accounts[0].token;
 const historical=await call(base,token,path);
 assert.equal(historical.revision,3);
 assert.equal(historical.view.days[0].schedule[0].start,'10:45');
 assert.ok(historical.review.unresolved.some(f=>f.code==='APPOINTMENT_UNRESOLVED'));
 const correction={...bad,baseRevision:3,proposedStart:660};
 const preview=await call(base,token,'/general/trips/edit-preview',correction);
 const accepted=await call(base,token,'/general/trips/edit-approve',{command:correction,previewFingerprint:preview.previewFingerprint});
 assert.equal(accepted.trip.revision,4);
 await call(base,host.accounts[1].token,path,undefined,404);
 await host.close();
 host=open({...options,reopen:true});base=await host.listen();token=host.accounts[0].token;
 const repaired=await call(base,token,path);
 assert.equal(repaired.revision,4);
 assert.equal(repaired.view.days[0].schedule[0].start,'11:00');
 assert.deepEqual((await call(base,token,'/general/sessions/'+request.requestId+'/result')).response,response);
 assert.equal(calls,1);
 await host.close();
 const check=new DatabaseSync(join(dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const {receipt}=check.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(request.requestId);
  assert.deepEqual(openGeneralOperatorArchive(dir).read(JSON.parse(receipt)).bytes,bytes);
 }finally{check.close()}
});
test('V4 unknown outcome survives switch to native and restart without a second transport',async t=>{
 const dir=directory(t),authorization=grant(dir);let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],testTransport:async()=>{calls++;throw new Error('synthetic lost reply')}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const first=await lock(base,token),unknown=await call(base,token,'/general/run',first);
 assert.equal(unknown.status,'unknown_outcome');assert.equal(calls,1);
 await host.close();host=open({...options,reopen:true,travelerAnswer:true});base=await host.listen();token=host.accounts[0].token;
 const second=await lock(base,token),again=await call(base,token,'/general/run',second);
 assert.notEqual(second.binding.requestFingerprint,first.binding.requestFingerprint);
 assert.equal(again.status,'unknown_outcome');assert.equal(again.receipt.receiptId,unknown.receipt.receiptId);assert.equal(calls,1);
 assert.equal((await call(base,token,'/general/sessions/'+second.requestId)).requestId,first.requestId);
 await call(base,host.accounts[1].token,'/general/sessions/'+first.requestId,undefined,404);
});

// All live-shaped checks below use a temporary isolated DB and claim-only
// calls, with no transport. The actual HTTP path uses the synthetic launcher.
import {prepareTravelerAnswerRequest,generalOperatorGrant} from '../server/reference-general-operator-budget.mjs';
import {openGeneralOperatorLedger} from '../server/reference-general-operator-ledger.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {generalOperatorLaunchOptions} from '../scripts/research-general-operator-web.mjs';
import {syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {summarizeGeneralReadback} from '../scripts/research-general-readback-diagnostics.mjs';
import {writeFileSync,existsSync} from 'node:fs';

const allowance=500000;
function nativeGrant(dir,form=input){
 const report=prepareTravelerAnswerRequest(form,{model,rates,inputTokenAllowance:allowance,createdAt:now});
 return {...grant(dir),scope:'operator_live',maxRequests:1,totalMicros:10000000,requestFingerprints:[report.requestFingerprint],taskFingerprint:report.taskFingerprint};
}
function liveEnvironment(dir){
 return {...env,RIHLA_GENERAL_OPERATOR_LIVE:'1',OPENAI_API_KEY:'test-placeholder-never-dispatch',RIHLA_PLAN_MODEL:model,
  RIHLA_OPENAI_DAILY_LIMIT:'1',RIHLA_USAGE_DB:join(dir,'general-operator-usage.sqlite'),RIHLA_GENERAL_OWNER_ID:owner,CHROME_BIN:'/test/chrome'};
}
function lockedLedger(ownerApi,form,native=true){
 const session=ownerApi.createSession();
 const legacy=buildGeneralCalibrationPreview({...form,requestId:session.requestId},{model,runId:session.runId,createdAt:session.timing.createdAt});
 const snapshot=native?travelerAnswerSnapshot(legacy):legacy;
 ownerApi.lockSnapshot(snapshot);
 const {requestId,runId,requestFingerprint,inputFingerprint}=snapshot;
 return {requestId,binding:{requestId,runId,requestFingerprint,inputFingerprint,snapshotFingerprint:jsonHash(snapshot)}};
}
function claimCommand(api,command){
 return api.claim(command.requestId,command.binding);
}
function initializeLiveTest(dir){
 openGeneralOperatorLedger(dir,{testOnly:false,liveEnabled:true,grant:null,rates,clock:()=>now}).close();
}
test('native live launcher needs the existing ledger, explicit native grant, one exact request and current task fingerprint',t=>{
 const dir=directory(t),settings=liveEnvironment(dir),a=nativeGrant(dir);
 assert.throws(()=>generalOperatorLaunchOptions(['--live-answer',dir],settings),{code:'GENERAL_OPERATOR_LAUNCH_INVALID'});
 assert.throws(()=>openGeneralOperatorLedger(dir,{testOnly:false,liveEnabled:true,grant:a,rates}),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 initializeLiveTest(dir);
 const path=join(dir,'general-operator-approval.json'),write=value=>writeFileSync(path,JSON.stringify(value),{mode:0o600});
 const {taskFingerprint,...legacy}=a;
 write(legacy);
 assert.throws(()=>generalOperatorLaunchOptions(['--live-answer',dir],settings),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 for(const altered of [{...a,requestFingerprints:null},{...a,maxRequests:2},{...a,taskFingerprint:'a'.repeat(64)}]){
  assert.throws(()=>generalOperatorGrant(altered,{testOnly:false,model,rates,directory:dir}),{code:'GENERAL_OPERATOR_APPROVAL_INVALID'});
 }
 write(a);
 assert.throws(()=>generalOperatorLaunchOptions(['--live',dir],settings),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 assert.throws(()=>generalOperatorLaunchOptions(['--live-answer',dir],{...settings,RIHLA_GENERAL_OPERATOR_LIVE:'0'}),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 const setup=generalOperatorLaunchOptions(['--live-answer',dir],settings);
 assert.equal(setup.options.travelerAnswer,true);
 assert.equal(setup.options.reopen,true);
 assert.equal(setup.options.testTransport,undefined);
 // Only previews: never call run on a live-shaped access in this test.
 const live=openGeneralOperatorAccess(dir,setup.options);
 try{
  const api=live.forOwner(owner),session=api.createSession(),form={...input,requestId:session.requestId};
  const preview=api.preview(form);
  assert.equal(preview.taskIdentity.fingerprint,taskFingerprint);
  assert.equal(preview.requestFingerprint,a.requestFingerprints[0]);
  assert.equal(preview.receipt,null);
  api.finalize(form,preview.binding);
  assert.equal(api.recover(session.requestId).status,'preview_locked');
 }finally{live.close()}
 assert.equal(existsSync(join(dir,'general-operator-usage.sqlite')),false);
 assert.equal(existsSync(join(dir,'general-operator-operations.sqlite')),false);
});

test('live-shaped ledger gate: no legacy authority, mismatched body, owner or revoked approval; cross-family recovery precedes authorization',t=>{
 const dir=directory(t);initializeLiveTest(dir);
 const a=nativeGrant(dir),base={testOnly:false,liveEnabled:true,reopen:true,rates,clock:()=>now};
 const oldGrant={...a};delete oldGrant.taskFingerprint;
 const old=openGeneralOperatorLedger(dir,{...base,grant:oldGrant,validateGrant:()=>{}});
 try{
  const api=old.forOwner(owner),command=lockedLedger(api,input);
  assert.throws(()=>claimCommand(api,command),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
  assert.equal(api.recover(command.requestId).receipt,null);
 }finally{old.close()}
 // old grant ID cannot be reused for native authority.
 assert.throws(()=>openGeneralOperatorLedger(dir,{...base,grant:a,validateGrant:()=>{}}),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 const approved={...a,grantId:randomUUID()};
 let revalidate=false;
 const gate=openGeneralOperatorLedger(dir,{...base,grant:approved,validateGrant:()=>{
  if(!revalidate)throw Object.assign(new Error('revoked'),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 }});
 let receipt,first;
 try{
  const api=gate.forOwner(owner),wrong=gate.forOwner(other);
  for(const [access,form,native] of [[api,{...input,destination:'وجهة مختلفة'},true],[api,input,false],[wrong,input,true]]){
   const command=lockedLedger(access,form,native);
   assert.throws(()=>claimCommand(access,command),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
   assert.equal(access.recover(command.requestId).receipt,null);
  }
  first=lockedLedger(api,input);
  assert.throws(()=>claimCommand(api,first),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
  assert.equal(api.recover(first.requestId).receipt,null);
  revalidate=true;
  const claim=claimCommand(api,first);assert.equal(claim.claimed,true);
  receipt=claim.state.receipt;assert.equal(receipt.scope,'single_live_general_request');
  assert.equal(claim.state.status,'unknown_outcome');
  // We do NOT dispatch or create a provider response.
  assert.equal(claimCommand(api,first).claimed,false);
  const second=lockedLedger(api,input);
  assert.equal(claimCommand(api,second).state.receipt.receiptId,receipt.receiptId);
 }finally{gate.close()}
 const reopened=openGeneralOperatorLedger(dir,{...base,grant:null});
 try{
  const api=reopened.forOwner(owner),legacy=lockedLedger(api,input,false);
  const recovered=claimCommand(api,legacy);
  assert.equal(recovered.claimed,false);assert.equal(recovered.state.receipt.receiptId,receipt.receiptId);
  assert.equal(recovered.state.status,'unknown_outcome');assert.equal(recovered.state.requestId,first.requestId);
  const distinct=lockedLedger(api,{...input,destination:'طلب آخر'});
  assert.throws(()=>claimCommand(api,distinct),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 }finally{reopened.close()}
 const db=new DatabaseSync(join(dir,'general-operator.sqlite'),{readOnly:true});
 try{assert.equal(db.prepare('SELECT COUNT(*) AS n FROM general_operator_requests WHERE claim_id IS NOT NULL').get().n,1)}
 finally{db.close()}
 assert.equal(existsSync(join(dir,'general-operator-usage.sqlite')),false);
});
test('free native owner command uses the actual operator, full local wire archive, draft, edit and restart',async t=>{
 const dir=directory(t),settings={CHROME_BIN:'/test/chrome',RIHLA_GENERAL_OWNER_ID:owner,OPENAI_API_KEY:'never-copy'};
 const setup=generalOperatorLaunchOptions(['--test-answer',dir],settings);
 assert.equal(setup.options.travelerAnswer,true);assert.equal(setup.options.testOnly,true);assert.equal(setup.options.env.OPENAI_API_KEY,undefined);
 let calls=0;
 const form={...input,origin:'الرياض',travelerScenario:{returnCity:'الرياض'}};
 const options={...setup.options,directory:dir,owners:[owner],testTransport:(body,callbacks)=>{
  calls++;return syntheticTravelerAnswerTransport(body,callbacks);
 }};
 let host=open(options);
 t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const command=await lock(base,token,form),run=await call(base,token,'/general/run',command);
 assert.equal(run.status,'completed');assert.equal(run.networkExecuted,false);
 const result=await call(base,token,'/general/sessions/'+command.requestId+'/result');
 const view=result.travelerAnswer.view;
 assert.equal(view.outbound.alternatives.length,1);assert.equal(view.return.alternatives.length,1);
 assert.equal(view.lodging[0].options.length,2);assert.equal(view.lodging[0].options[0].pricePerNight,null);
 const saved=await call(base,token,'/general/trips',{...command,intent:'draft'}),id=saved.trip.id;
 const stored=await call(base,token,'/general/trips/'+id);
 const protectedEntry=stored.view.days[0].schedule.find(row=>row.title==='موعد محمي');
 await call(base,token,'/general/trips/edit-preview',{tripId:id,baseRevision:stored.revision,activityId:protectedEntry.id,proposedStart:615},409);
 const c=stored.choices.find(row=>row.id!==protectedEntry.id);assert.ok(c);
 const edit={tripId:id,baseRevision:stored.revision,activityId:c.id,proposedStart:c.proposedStart};
 const preview=await call(base,token,'/general/trips/edit-preview',edit),approval={command:edit,previewFingerprint:preview.previewFingerprint};
 const changed=await call(base,token,'/general/trips/edit-approve',approval);
 await host.close();
 host=open({...options,reopen:true});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,'/general/trips/edit-approve',approval),changed);
 assert.equal((await call(base,token,'/general/trips/'+id)).revision,changed.trip.revision);
 assert.equal((await call(base,token,'/general/run',command)).receipt.receiptId,run.receipt.receiptId);
 assert.equal((await call(base,token,'/general/trips',{...command,intent:'draft'})).trip.id,id);
 assert.equal(calls,1);
 await host.close();
 const db=new DatabaseSync(join(dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const row=db.prepare('SELECT receipt,snapshot FROM general_operator_requests WHERE request_id=?').get(command.requestId);
  const copy=openGeneralOperatorArchive(dir).read(JSON.parse(row.receipt));
  assert.deepEqual(copy.bytes,Buffer.from(JSON.stringify(result.response,null,2)));
  const report=summarizeGeneralReadback(JSON.parse(row.snapshot),result.response);
  assert.equal(report.task,'traveler_answer');assert.equal(report.dayCount,2);assert.equal(report.canSaveDraft,true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 }finally{db.close()}
 assert.equal(existsSync(join(dir,'general-operator.sqlite')),false);
});

// Vienna-shaped counterexample, not the private Vienna archive. The existing
// airport transfer ends at 06:55; a 07:50 flight leaves its buffer unresolved.
function optionAnswer(){
 const answer=nativeAnswer(),home={city:'Riyadh',country:null,zone:'Asia/Riyadh'},base={city:input.destination,country:null,zone:'Europe/Madrid'};
 const airport=place('Test airport'),hotel=place('Hotel A');
 const fare=(amount,currency,unit)=>({amount,currency,unit,basis:'estimate',observedAt:'2026-12-25',evidence:[]});
 const flight=(departure,arrival,amount)=>({mode:'flight',carrier:'Synthetic',serviceNumber:null,departurePlace:airport,arrivalPlace:null,
  departure,arrival,durationMinutes:null,connections:[],price:fare(amount,'EUR','per person'),bookingUrl:null,note:null,evidence:[]});
 const stay=(name,recommended,amount)=>({name,address:null,area:null,room:null,pricePerNight:fare(amount,'SAR','room/night'),bookingUrl:null,note:null,evidence:[],recommended});
 answer.returnCity=home;
 answer.return={from:base,to:home,recommended:flight('2027-05-05T11:00+02:00','2027-05-05T17:00+03:00',200),
  alternatives:[flight('2027-05-05T07:50+02:00','2027-05-05T13:00+03:00',150),
   flight('2027-05-05T06:45+02:00','2027-05-05T12:00+03:00',100),
   flight('2027-05-04T10:15+02:00','2027-05-04T16:00+03:00',90)],note:null};
 answer.lodging=[{city:input.destination,checkIn:input.startDate,checkOut:input.endDate,options:[stay('Hotel A',true,300),stay('Hotel B',false,250)],note:null}];
 answer.days[0].overnightCity=input.destination;
 answer.days.push({date:input.endDate,city:input.destination,zone:'Europe/Madrid',overnightCity:null,startPlace:hotel,endPlace:airport,
  schedule:[{...entry('Airport transfer','Test airport','06:30','06:55'),kind:'transport',place:null,from:hotel,to:airport,durationMinutes:25}],
  optionalIdeas:[],note:null});
 return answer;
}
test('option edits are durable and isolated: early airport alternative, fixed time, unchanged archive, one synthetic call',async t=>{
 const dir=directory(t),authorization=grant(dir),answer=optionAnswer();
 const response=raw();response.output[0].content[0].text=JSON.stringify(answer);
 const bytes=Buffer.from(JSON.stringify(response,null,2));let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],
  testTransport:async(_body,callbacks)=>{calls++;callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response;}};
 let host=open({...options,travelerAnswer:true});t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const command=await lock(base,token,{...input,travelers:{adults:2,children:0},travelerScenario:{returnCity:'Riyadh'}});
 await call(base,token,'/general/run',command);
 const save=await call(base,token,'/general/trips',{...command,intent:'draft'}),tripId=save.trip.id,path='/general/trips/'+tripId;
 const original=await call(base,token,path);
 const select={tripId,baseRevision:2,kind:'select_travel',targetId:'return',optionId:'return-alternative-1'};
 const previewPath='/general/trips/edit-preview',approvePath='/general/trips/edit-approve';
 await call(base,token,previewPath,{...select,optionId:'return-alternative-2'},409);
 await call(base,token,previewPath,{...select,optionId:'return-alternative-3'},409);
 await call(base,token,previewPath,{...select,optionId:'outbound-alternative-1'},409);
 await call(base,host.accounts[1].token,previewPath,select,404);
 const preview=await call(base,token,previewPath,select);
 assert.equal(preview.status,'option_edit_preview');assert.equal(preview.previousOptionId,'return-recommended');
 assert.ok(preview.review.unresolved.some(o=>o.code==='SELECTED_TRAVEL_CONNECTION_REVIEW'));
 assert.deepEqual(preview.costSummary.totals,[{currency:'EUR',amount:300}]);
 const approve={command:select,previewFingerprint:preview.previewFingerprint};
 const applied=await call(base,token,approvePath,approve);
 assert.equal(applied.trip.revision,3);
 await call(base,token,previewPath,{...select,optionId:'return-recommended'},409);
 const hotel={tripId,baseRevision:3,kind:'select_lodging',targetId:'stay-1',optionId:'stay-1-option-2'};
 const hp=await call(base,token,previewPath,hotel);
 assert.ok(hp.review.unresolved.some(o=>o.code==='SELECTED_LODGING_CONNECTION_REVIEW'));
 const ha={command:hotel,previewFingerprint:hp.previewFingerprint};
 assert.equal((await call(base,token,approvePath,ha)).trip.revision,4);
 // Existing visit-edit shape still composes with option overlays.
 const visit={tripId,baseRevision:4,activityId:'day-1-entry-2',proposedStart:795};
 const vp=await call(base,token,previewPath,visit);
 assert.equal((await call(base,token,approvePath,{command:visit,previewFingerprint:vp.previewFingerprint})).trip.revision,5);
 await host.close();host=open({...options,reopen:true,travelerAnswer:false});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,approvePath,approve),applied);
 assert.equal((await call(base,token,approvePath,ha)).trip.revision,4);
 const saved=await call(base,token,path);
 assert.equal(saved.revision,5);assert.equal(saved.view.return.selectedOptionId,'return-alternative-1');
 assert.deepEqual(saved.view.return.recommended,original.view.return.recommended);
 assert.deepEqual(saved.view.return.alternatives,original.view.return.alternatives);
 assert.equal(saved.view.lodging[0].selectedOptionId,'stay-1-option-2');
 assert.deepEqual(saved.view.lodging[0].options,original.view.lodging[0].options);
 assert.equal(saved.view.days[0].schedule[0].start,'10:00');
 assert.equal(saved.view.days[0].schedule[1].start,'13:15');
 assert.deepEqual(saved.view.days[1],original.view.days[1]);
 assert.equal(saved.bookingExecuted,false);assert.equal(calls,1);
 await host.close();
 const db=new DatabaseSync(join(dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(command.requestId).receipt);
  assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,bytes);
 }finally{db.close()}
});

test('structural activity edits replay across restart, preserve later slot IDs and compose with flight selection',async t=>{
 const dir=directory(t),authorization=grant(dir),answer=optionAnswer(),day=answer.days[0];
 day.schedule.push({...entry('Walk from park','Plaza','14:00','14:30'),kind:'transport',place:null,from:place('الحديقة'),to:place('Plaza'),durationMinutes:30});
 day.schedule.push(entry('Plaza visit','Plaza','15:00','16:00'),entry('Evening museum','Evening museum','17:00','18:00'));
 day.optionalIdeas.push(entry('Gallery','Gallery','15:00','16:00'),entry('Unknown timing','Unknown',null,null));
 const response=raw();response.output[0].content[0].text=JSON.stringify(answer);
 const bytes=Buffer.from(JSON.stringify(response,null,2));let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],
  testTransport:async(_body,callbacks)=>{calls++;callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response;}};
 let host=open({...options,travelerAnswer:true});t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const command=await lock(base,token);
 await call(base,token,'/general/run',command);
 const save=await call(base,token,'/general/trips',{...command,intent:'draft'}),tripId=save.trip.id,path='/general/trips/'+tripId;
 const initial=await call(base,token,path),previewPath='/general/trips/edit-preview',approvePath='/general/trips/edit-approve';
 const remove={tripId,baseRevision:2,kind:'remove_activity',activityId:'day-1-entry-2'};
 assert.equal(initial.activityChoices.some(c=>c.activityId==='day-1-entry-1'),false);
 assert.ok(initial.activityChoices.some(c=>c.activityId==='day-1-entry-4'&&c.optionIds.includes('day-1-idea-1')));
 await call(base,token,previewPath,{...remove,activityId:'day-1-entry-1'},409);
 await call(base,host.accounts[1].token,previewPath,remove,404);
 const preview=await call(base,token,previewPath,remove);
 assert.equal(preview.status,'activity_edit_preview');assert.equal(preview.replacementEntry,null);
 assert.equal(preview.previousEntry.id,'day-1-entry-2');
 assert.ok(preview.review.unresolved.some(f=>f.code==='ACTIVITY_REMOVAL_CONNECTION_REVIEW'));
 assert.equal((await call(base,token,path)).revision,2);
 await call(base,token,approvePath,{command:remove,previewFingerprint:'0'.repeat(64)},409);
 const approve={command:remove,previewFingerprint:preview.previewFingerprint};
 const removed=await call(base,token,approvePath,approve);
 assert.equal(removed.status,'activity_edit_saved');assert.equal(removed.trip.revision,3);
 const later=await call(base,token,path);
 assert.deepEqual(later.view.days[0].schedule.map(e=>e.id),['day-1-entry-1','day-1-entry-3','day-1-entry-4','day-1-entry-5']);
 const transport=later.view.days[0].schedule.find(e=>e.id==='day-1-entry-3');
 assert.equal(transport.start,'14:00');assert.equal(transport.links.fromId,null);
 assert.equal(transport.links.toId,'day-1-entry-4');
 // Moving a later unaffected slot must not use its new array index.
 const move={tripId,baseRevision:3,activityId:'day-1-entry-5',proposedStart:1035};
 const mp=await call(base,token,previewPath,move);
 await call(base,token,approvePath,{command:move,previewFingerprint:mp.previewFingerprint});
 const replace={tripId,baseRevision:4,kind:'replace_activity',activityId:'day-1-entry-4',optionId:'day-1-idea-1'};
 await call(base,token,previewPath,{...replace,optionId:'day-2-idea-1'},409);
 const rp=await call(base,token,previewPath,replace);
 assert.equal(rp.replacementEntry.title,'Gallery');assert.equal(rp.replacementEntry.id,'day-1-entry-4');
 const ra={command:replace,previewFingerprint:rp.previewFingerprint};
 const replaced=await call(base,token,approvePath,ra);
 assert.equal(replaced.trip.revision,5);
 await call(base,token,previewPath,{...replace,baseRevision:5,activityId:'day-1-entry-5'},409);
 const select={tripId,baseRevision:5,kind:'select_travel',targetId:'return',optionId:'return-alternative-1'};
 const sp=await call(base,token,previewPath,select);
 await call(base,token,approvePath,{command:select,previewFingerprint:sp.previewFingerprint});
 const shift={tripId,baseRevision:6,activityId:'day-1-entry-4',proposedStart:915};
 const shifted=await call(base,token,previewPath,shift);
 await call(base,token,approvePath,{command:shift,previewFingerprint:shifted.previewFingerprint});
 await host.close();host=open({...options,reopen:true,travelerAnswer:false});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,approvePath,approve),removed);
 assert.deepEqual(await call(base,token,approvePath,ra),replaced);
 const current=await call(base,token,path);
 assert.equal(current.revision,7);assert.equal(current.view.return.selectedOptionId,'return-alternative-1');
 assert.equal(current.view.days[0].schedule[0].start,'10:00');
 assert.equal(current.view.days[0].schedule[2].title,'Gallery');assert.equal(current.view.days[0].schedule[2].start,'15:15');
 assert.equal(current.view.days[0].schedule[3].title,'Evening museum');assert.equal(current.view.days[0].schedule[3].start,'17:15');
 assert.deepEqual(current.view.days[0].optionalIdeas.map(e=>e.id),['day-1-idea-2']);
 assert.equal(current.bookingExecuted,false);assert.equal(calls,1);
 assert.deepEqual((await call(base,token,'/general/sessions/'+command.requestId+'/result')).response,response);
 await host.close();
 const db=new DatabaseSync(join(dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(command.requestId).receipt);
  assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,bytes);
 }finally{db.close()}
});

test('a real saved traveler answer accepts a reviewed imported reservation without changing its protected visit or archived bytes',async t=>{
 const dir=directory(t),response=raw(),bytes=Buffer.from(JSON.stringify(response,null,2));let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:grant(dir),owners:[owner,other],travelerAnswer:true,
  testTransport:async(_body,callbacks)=>{calls++;callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const request=await lock(base,token);
 await call(base,token,'/general/run',request);
 const saved=await call(base,token,'/general/trips',{...request,intent:'draft'}),tripId=saved.trip.id,route='/general/trips/'+tripId;
 const original=await call(base,token,route);
 assert.equal(original.view.days[0].schedule[0].start,'10:00');
 await host.close();
 const path=join(dir,'general-operator-test.sqlite'),domain='mail.rihla.invalid';
 const sessions=openSessions(path,{clock:()=>now});sessions.provision(owner);
 const store=openOwnedStore(path,{ownerId:owner,clock:()=>now}),db=new DatabaseSync(path);
 try{
  const before=db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get(owner,tripId).body;
  const recipient=store.issueBookingMailAlias(null,domain).address;
  const markup={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SYNTHETIC-ARCHIVE-LINK',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Hotel',name:'Synthetic stay',address:{addressLocality:input.destination}},checkinTime:input.startDate,checkoutTime:input.endDate};
  const result=ingestBookingMail(db,{recipient,deliveryId:'archive-link',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations:true});
  assert.equal(result.added,1);
  const [item]=store.listBookingInboxItems();
  assert.deepEqual(item.association.candidates,[{tripId,baseRevision:2,reason:'lodging_overlap'}]);
  const linked=store.confirmBookingReview({id:item.id,tripId,baseRevision:2,reviewToken:store.readBookingReview(item.id).reviewToken,confirm:true});
  assert.equal(linked.status,'linked');
  assert.equal(db.prepare('SELECT body FROM owned_trips WHERE owner_id=? AND id=?').get(owner,tripId).body,before);
  const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(request.requestId).receipt);
  assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,bytes);
 }finally{db.close();store.close();sessions.close()}
 host=open({...options,reopen:true});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,route),original);
 assert.deepEqual((await call(base,token,'/general/sessions/'+request.requestId+'/result')).response,response);
 assert.equal(calls,1);
});

test('bookings received before native save refresh on committed revisions only, without relinking a rejected association',async t=>{
 const dir=directory(t),response=raw(),bytes=Buffer.from(JSON.stringify(response,null,2));let calls=0;
 const options={directory:dir,testOnly:true,model,env,grant:grant(dir),owners:[owner,other],travelerAnswer:true,
  testTransport:async(_body,callbacks)=>{calls++;callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return response}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const path=join(dir,'general-operator-test.sqlite'),domain='mail.rihla.invalid';
 const sessions=openSessions(path,{clock:()=>now});sessions.provision(owner);sessions.provision(other);
 const store=openOwnedStore(path,{ownerId:owner,clock:()=>now}),foreign=openOwnedStore(path,{ownerId:other,clock:()=>now}),db=new DatabaseSync(path);
 t.after(()=>{db.close();foreign.close();store.close();sessions.close()});
 const alias=store.issueBookingMailAlias(null,domain).address,foreignAlias=foreign.issueBookingMailAlias(null,domain).address;
 function receive(id,recipient=alias,prepareAssociations=true){
  const markup={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:id,reservationStatus:'ReservationConfirmed',
   reservationFor:{'@type':'Hotel',name:id,address:{addressLocality:input.destination}},checkinTime:input.startDate,checkoutTime:input.endDate};
  assert.equal(ingestBookingMail(db,{recipient,deliveryId:id,channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key:Buffer.alloc(32,8),clock:()=>now,prepareAssociations}).added,1);
 }
 const item=(name,source=store)=>source.listBookingInboxItems().find(row=>row.extracted.title===name);
 receive('pending');receive('declined');receive('legacy',alias,false);receive('foreign',foreignAlias);
 const initial=item('pending'),foreignBefore=item('foreign',foreign),legacyBefore=item('legacy');
 assert.equal(initial.association.state,'unmatched');assert.equal(initial.association.associationRevision,1);
 const request=await lock(base,token);await call(base,token,'/general/run',request);
 const saveCommand={...request,intent:'draft'},saved=await call(base,token,'/general/trips',saveCommand),tripId=saved.trip.id;
 const linkedCandidate=item('pending');
 assert.deepEqual(linkedCandidate.association.candidates,[{tripId,baseRevision:2,reason:'lodging_overlap'}]);
 assert.equal(linkedCandidate.association.associationRevision,2);
 assert.deepEqual(await call(base,token,'/general/trips',saveCommand),saved);
 assert.deepEqual(item('pending'),linkedCandidate);
 const declined=item('declined'),declineToken=store.readBookingAssociation(declined.id).reviewToken;
 store.unlinkBookingAssociation({id:declined.id,associationRevision:declined.association.associationRevision,reviewToken:declineToken,confirm:true});
 const unlinked=item('declined'),oldToken=store.readBookingReview(linkedCandidate.id).reviewToken;
 const edit={tripId,baseRevision:2,activityId:'day-1-entry-2',proposedStart:795};
 const preview=await call(base,token,'/general/trips/edit-preview',edit);
 assert.deepEqual(item('pending'),linkedCandidate);
 const approve={command:edit,previewFingerprint:preview.previewFingerprint};
 const changed=await call(base,token,'/general/trips/edit-approve',approve);
 const refreshed=item('pending');
 assert.deepEqual(refreshed.association.candidates,[{tripId,baseRevision:3,reason:'lodging_overlap'}]);
 assert.equal(refreshed.association.associationRevision,3);
 assert.throws(()=>store.confirmBookingReview({id:refreshed.id,tripId,baseRevision:3,reviewToken:oldToken,confirm:true}),{status:409});
 assert.deepEqual(await call(base,token,'/general/trips/edit-approve',approve),changed);
 assert.deepEqual(item('pending'),refreshed);
 assert.deepEqual(item('declined'),unlinked);
 assert.deepEqual(item('foreign',foreign),foreignBefore);
 assert.equal(item('legacy').association,legacyBefore.association);
 await host.close();host=open({...options,reopen:true});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(item('pending'),refreshed);
 const trip=await call(base,token,'/general/trips/'+tripId);
 assert.equal(trip.view.days[0].schedule[0].start,'10:00');assert.equal(trip.view.days[0].schedule[1].start,'13:15');
 const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(request.requestId).receipt);
 assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,bytes);assert.equal(calls,1);
});
