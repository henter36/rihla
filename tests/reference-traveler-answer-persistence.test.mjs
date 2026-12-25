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
