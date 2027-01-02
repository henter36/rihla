import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createGeneralOperatorWebServer as open} from '../server/reference-general-rehearsal-web.mjs';
import {openGeneralOperatorAccess as access} from '../server/reference-general-operator-access.mjs';
import {prepareGeneralOperatorBatch} from '../server/reference-general-operator-budget.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {openGeneralCalibrationRehearsalLedger} from '../server/reference-general-rehearsal-ledger.mjs';
import {meterProviderCall} from '../server/provider-meter.mjs';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {calibrationLoopback} from '../server/providers.mjs';
import {createServer} from 'node:http';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';

const model='gpt-test-only',owner='owner',other='other';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const env={RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})};
const allowance=500000;
const free={destination:'مسقط وصور',startDate:'2027-05-01',endDate:'2027-05-04',travelers:{adults:1,children:0},planning:{zone:'Asia/Muscat'},
 travelerScenario:{preferences:'طلب حر مستقل'},fixedAppointments:[{date:'2027-05-02',title:'موعد محمي',place:'موقع الموعد',start:900,duration:60}]};
const fixtures=new URL('../server/fixtures/general-calibration/',import.meta.url);
const forms=readdirSync(fixtures).filter(x=>x.endsWith('.json')).sort((a,b)=>a.localeCompare(b)).map(x=>JSON.parse(readFileSync(new URL(x,fixtures),'utf8')));
const cases=[...forms,{label:'free',input:free}];
const now=Date.now();
function directory(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-operator-')));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}
function grant(dir,override={}){
 return {grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',
  model,approvedAt:now-10000,expiresAt:now+3600000,maxRequests:20,perRequestMicros:10000000,totalMicros:200000000,
  inputTokenAllowance:allowance,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates),...override};
}
async function call(base,token,path,body,expected=200){
 const res=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
  ...(body===undefined?{}:{body:JSON.stringify(body)})});
 const data=await res.json();assert.equal(res.status,expected,JSON.stringify(data));return data;
}
async function lock(base,token,input){
 const session=await call(base,token,'/general/sessions',{},201),form={...input,requestId:session.requestId};
 const preview=await call(base,token,'/general/preview',{input:form});
 const finalized=await call(base,token,'/general/finalize',{input:form,binding:preview.binding});
 assert.equal(finalized.locked,true);assert.equal(finalized.receipt,null);
 return {requestId:session.requestId,binding:finalized.binding};
}
const unknown={basis:'unknown',citations:[]};
const place=name=>({name,address:null,identity:unknown,location:unknown});
const activity=(id,title,name,start,durationMinutes,protectedActivityId=null)=>({id,title,place:place(name),
 kind:protectedActivityId?'protected':'place',protectedActivityId,start,durationMinutes,duration:unknown,dateEvidence:unknown,hours:unknown,
 openingStart:null,openingEnd:null,summary:null,price:null,priceEvidence:unknown,availability:'unknown',availabilityEvidence:unknown,note:null});
const leg=(id,fromId,toId)=>({id,fromId,toId,mode:'walk',departAt:null,arriveAt:null,durationMinutes:10,duration:unknown,note:null});
function dateAt(start,i){return new Date(Date.parse(start)+i*86400000).toISOString().slice(0,10)}
// Deliberately synthetic model output, built only in tests from the actual
// submitted request. No provider call or claim of researched geography.
function syntheticDay(context,date,i){
 const zone=context.planning.zone??'Asia/Riyadh';
 const fixed=context.ownedAppointments.filter(a=>a.date===date).map(a=>activity('fixed-'+a.id,a.title,a.place,a.start,a.durationMinutes,a.id));
 const late=i===0&&context.travelerScenario?.arrival?.earliest.slice(11,13)==='22';
 const candidates=fixed.length?fixed:[activity('v'+i,'زيارة اصطناعية','مكان اختبار',720,30)];
 const visits=late?[]:candidates;
 const ids=['start',...visits.map(v=>v.id),'end'];
 return {id:'day'+i,date,zone,city:context.destination,start:late?1320:540,end:late?1380:1200,startPlace:place('بداية اختبار'),
  endPlace:place('نهاية اختبار'),visits,legs:ids.slice(1).map((to,k)=>leg('leg'+i+'-'+k,ids[k],to)),preliminaryOptions:[],freeTimeNote:null};
}
const citiesByDestination={'روما، فلورنسا، البندقية':['روما','فلورنسا','البندقية'],'زيورخ، إنترلاكن، لوسيرن':['زيورخ','إنترلاكن','لوسيرن'],
 'القاهرة والأقصر':['القاهرة','الأقصر'],'سيول وبوسان':['سيول','بوسان'],'مسقط وصور':['مسقط','صور']};
function mainSegment(id,role,fromStopId,toStopId,departAt=null,arriveAt=null,durationMinutes=null){
 return {id,role,fromStopId,toStopId,fromPlace:null,toPlace:null,mode:departAt?'flight':null,departAt,arriveAt,timing:unknown,
  durationMinutes,duration:unknown,cost:null,costEvidence:unknown,alternatives:[],note:null};
}
function syntheticJourney(context){
 const cities=citiesByDestination[context.destination]??[context.destination],zone=context.planning.zone??'Asia/Riyadh';
 const dateLine=context.travelerScenario?.dateLineCrossing===true,days=[],stops=[],intercity=[],dayBindings=[];
 const count=(Date.parse(context.endDate)-Date.parse(context.startDate))/86400000+1;
 let cursor=0;
 for(const [i,city] of cities.entries()){
  const stay=Math.ceil((count-cursor)/(cities.length-i)),id='stop'+i;
  stops.push({id,city,country:null,zone,arrivalDate:dateAt(context.startDate,cursor),departureDate:dateAt(context.startDate,cursor+stay-1)});
  if(i)intercity.push(mainSegment('move'+i,'intercity','stop'+(i-1),id));
  for(let j=0;j<stay;j++,cursor++){
   const d=syntheticDay({...context,destination:city},dateAt(context.startDate,cursor),cursor);
   days.push(d);dayBindings.push({dayId:d.id,stopId:id,lodgingGroupId:null});
  }
 }
 let origin=context.origin===null?null:{city:context.origin,country:context.originCountry,zone:null};
 let returnCity=null,outbound={stopId:stops[0].id,place:null,segment:null},back={stopId:stops.at(-1).id,place:null,segment:null};
 if(dateLine){
  origin={...origin,zone:'Asia/Tokyo'};returnCity=structuredClone(origin);
  outbound={...outbound,segment:mainSegment('go','outbound','origin','stop0','2027-04-08T19:00:00+09:00','2027-04-08T07:00:00-10:00',420)};
  back={...back,segment:mainSegment('back','return','stop0','return_city','2027-04-14T18:00:00-10:00','2027-04-15T22:00:00+09:00',540)};
 }
 return {schemaVersion:4,result:'plan',question:null,days,journey:{origin,returnCity,stops,outbound,return:back,intercity,lodging:[],dayBindings,
  pendingTravelDates:[],estimatedTotalCost:null}};
}
function syntheticResponse(body){
 const plan=syntheticJourney(JSON.parse(body.input));
 return {id:'synthetic-response',status:'completed',output:[{type:'web_search_call',status:'completed',action:{sources:[{url:'https://example.invalid/source'}]}},
  {type:'message',content:[{type:'output_text',text:JSON.stringify(plan),annotations:[{type:'url_citation',url:'https://example.invalid/source',title:'synthetic source',start_index:0,end_index:1}]}]}],
  usage:{input_tokens:100,input_tokens_details:{cached_tokens:0},output_tokens:200,output_tokens_details:{reasoning_tokens:20}}};
}
test('the ten unchanged CAL forms prepare distinct request fingerprints and estimates without receipts or network',()=>{
 const batch=prepareGeneralOperatorBatch(forms,{model,rates,inputTokenAllowance:allowance});
 assert.equal(batch.rows.length,10);assert.equal(new Set(batch.rows.map(r=>r.requestFingerprint)).size,10);
 assert.equal(batch.totalMicros,batch.rows.reduce((sum,r)=>sum+r.estimate.reservedMicros,0));
 assert.equal(batch.dispatchApproved,false);assert.equal(batch.networkExecuted,false);
 assert.equal(prepareGeneralOperatorBatch(forms,{model,rates:null,inputTokenAllowance:allowance}).estimatedUsd,null);
});
test('operator HTTP: ten original forms and an unregistered free request, source-rich raw recovery, save and protected edit, no paid provider',async t=>{
 const dir=directory(t),authorization=grant(dir),sent=new Map();
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],
  testTransport:async body=>{const fingerprint=jsonHash(body);sent.set(fingerprint,(sent.get(fingerprint)??0)+1);return syntheticResponse(body)}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token,wrong=host.accounts[1].token;
 const completed=[],receipts=new Set(),ids=new Set();
 for(const entry of cases){
  const command=await lock(base,token,entry.input);
  const expected=buildGeneralCalibrationPreview({...entry.input,requestId:command.requestId},{model,runId:command.binding.runId});
  assert.equal(command.binding.requestFingerprint,expected.requestFingerprint);
  await call(base,wrong,'/general/run',command,404);
  const [a,b]=await Promise.all([call(base,token,'/general/run',command),call(base,token,'/general/run',command)]);
  const done=await call(base,token,'/general/sessions/'+command.requestId);
  assert.equal(done.status,'completed');assert.equal(done.mode,'operator');assert.equal(done.networkExecuted,false);assert.equal(done.dispatchApproved,false);
  assert.equal(done.receipt.scope,'single_operator_test_request');assert.equal(a.receipt.receiptId,b.receipt.receiptId);
  assert.equal(sent.get(expected.requestFingerprint),1);
  receipts.add(done.receipt.receiptId);ids.add(done.requestId);
  const original=await call(base,token,'/general/sessions/'+command.requestId+'/result');
  assert.deepEqual(original.response,syntheticResponse(expected.requestBody));
  assert.deepEqual(original.context.input,{...entry.input,requestId:command.requestId});
  assert.equal(original.claims.journey.estimatedTotalCost,null);
  if(entry.label==='CAL-18')assert.equal(original.claims.journey.return.segment.arriveAt,'2027-04-15T22:00:00+09:00');
  assert.equal(original.response.output[0].action.sources[0].url,'https://example.invalid/source');
  assert.equal(done.review.canSave,true,entry.label+': '+JSON.stringify(done.review.issues));
  const [save,retry]=await Promise.all([call(base,token,'/general/trips',command),call(base,token,'/general/trips',command)]);
  assert.deepEqual(save,retry);
  const path='/general/trips/'+save.trip.id,trip=await call(base,token,path);
  assert.deepEqual(trip.plan,original.claims);await call(base,wrong,path,undefined,404);
  const visits=trip.plan.days.flatMap(d=>d.visits),flex=visits.find(v=>v.kind==='place'),fixed=visits.find(v=>v.kind==='protected');
  const edit={tripId:trip.id,baseRevision:2,activityId:flex.id,proposedStart:flex.start+15};
  if(fixed)await call(base,token,'/general/trips/edit-preview',{...edit,activityId:fixed.id},409);
  const preview=await call(base,token,'/general/trips/edit-preview',edit);
  const approve={command:edit,previewFingerprint:preview.previewFingerprint};
  await call(base,token,'/general/trips/edit-approve',approve);
  await call(base,token,'/general/trips/edit-approve',approve,409);
  const after=await call(base,token,path),changed=structuredClone(trip.plan);
  changed.days.flatMap(d=>d.visits).find(v=>v.id===flex.id).start+=15;
  assert.deepEqual(after.plan,changed);assert.equal(after.revision,3);
  completed.push({command,done,path,after});
 }
 assert.equal(receipts.size,11);assert.equal(ids.size,11);assert.equal(sent.size,11);
 // A fresh session with exactly the same final request cannot spend twice.
 const duplicate=await lock(base,token,free),same=await call(base,token,'/general/run',duplicate);
 assert.equal(same.requestId,completed.at(-1).command.requestId);
 assert.deepEqual(await call(base,token,'/general/sessions/'+duplicate.requestId),same);
 await host.close();
 host=open({directory:dir,testOnly:true,reopen:true,recoveryOnly:true,model:'changed',owners:[owner,other]});
 base=await host.listen();token=host.accounts[0].token;
 for(const {command,done,path,after} of completed){
  assert.deepEqual(await call(base,token,'/general/sessions/'+command.requestId),done);
  assert.deepEqual(await call(base,token,'/general/run',command),done);
  assert.deepEqual(await call(base,token,path),after);
 }
 assert.equal([...sent.values()].reduce((a,b)=>a+b,0),11);
});
test('claim and reservation are durable before response; restart and same-body new session never call transport again',async t=>{
 const dir=directory(t),authorization=grant(dir,{maxRequests:1});let attempts=0;
 const options={testOnly:true,model,env,grant:authorization,testTransport:async()=>{attempts++;throw Object.assign(new Error('simulated loss'),{code:'PROVIDER_UNAVAILABLE'})}};
 let db=access(dir,options),api=db.forOwner(owner);
 const s=api.createSession(),input={...free,requestId:s.requestId},p=api.preview(input);
 api.finalize(input,p.binding);const unknown=await api.run(s.requestId,p.binding);
 assert.equal(unknown.status,'unknown_outcome');assert.equal(unknown.result,null);assert.equal(attempts,1);db.close();
 db=access(dir,{...options,reopen:true});t.after(()=>db.close());api=db.forOwner(owner);
 assert.deepEqual(await api.run(s.requestId,p.binding),unknown);
 const next=api.createSession(),same={...free,requestId:next.requestId},q=api.preview(same);api.finalize(same,q.binding);
 assert.equal((await api.run(next.requestId,q.binding)).requestId,s.requestId);
 const third=api.createSession(),different={...free,destination:'طلب جديد',requestId:third.requestId},r=api.preview(different);
 api.finalize(different,r.binding);await assert.rejects(api.run(third.requestId,r.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
 assert.equal(api.recover(third.requestId).receipt,null);assert.equal(attempts,1);
});
test('live/test authority is isolated, exact request grant and budget cannot be expanded or borrowed',async t=>{
 const dir=directory(t),batch=prepareGeneralOperatorBatch(forms,{model,rates,inputTokenAllowance:allowance});
 const authorization=grant(dir,{requestFingerprints:batch.rows.map(x=>x.requestFingerprint),maxRequests:10});
 const options={testOnly:true,model,env,grant:authorization,testTransport:async()=>{assert.fail('not authorized')}};
 let db=access(dir,options),api=db.forOwner(owner);
 const session=api.createSession(),input={...free,requestId:session.requestId},p=api.preview(input);api.finalize(input,p.binding);
 await assert.rejects(api.run(session.requestId,p.binding),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 assert.equal(api.recover(session.requestId).receipt,null);db.close();
 assert.throws(()=>access(dir,{...options,reopen:true,grant:{...authorization,totalMicros:authorization.totalMicros+1}}),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 assert.throws(()=>access(dir,{liveEnabled:true,model,env,grant:authorization,testTransport:options.testTransport}),{code:'GENERAL_OPERATOR_MODE_REQUIRED'});
 assert.throws(()=>access(dir,{liveEnabled:true,model,env}),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
 assert.throws(()=>openGeneralCalibrationRehearsalLedger(dir,{testOnly:true,reopen:true}));
 // A copied test database is never accepted as a live operator ledger.
 writeFileSync(join(dir,'general-operator.sqlite'),readFileSync(join(dir,'general-operator-test.sqlite')),{mode:0o600});
 assert.throws(()=>access(dir,{liveEnabled:true,reopen:true,recoveryOnly:true,model}),{code:'REHEARSAL_LEDGER_PRIVATE_FILE_REQUIRED'});
});

test('the previous pinned V4 prompt still reads the raw original; new prompt describes multiple bases',async t=>{
 const {referenceGeneralTaskDefinition}=await import('../server/reference-general-task-definition.mjs');
 const {reviewGeneralJourneyResponse}=await import('../server/reference-general-journey-review.mjs');
 const previous=referenceGeneralTaskDefinition({legacyTopologyInstructions:true}),current=referenceGeneralTaskDefinition();
 const snapshot=buildGeneralCalibrationPreview({...free,requestId:randomUUID()},{model,runId:randomUUID()});
 const historical={...snapshot,taskIdentity:{...snapshot.taskIdentity,fingerprint:previous.fingerprint}};
 assert.notEqual(previous.fingerprint,current.fingerprint);
 assert.match(current.instructions,/آخر قاعدة مغادرة فعلية/);
 const raw=syntheticResponse(snapshot.requestBody);
 assert.deepEqual(reviewGeneralJourneyResponse(historical,raw).claims,reviewGeneralJourneyResponse(snapshot,raw).claims);
});

import {request as httpRequest} from 'node:http';
function discardReply(base,token,path,body){
 return new Promise((resolve,reject)=>{
  const bytes=JSON.stringify(body);
  const req=httpRequest(base+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':Buffer.byteLength(bytes)}},res=>{
   const status=res.statusCode;res.destroy();resolve(status);
  });
  req.on('error',reject);req.end(bytes);
 });
}
test('discarded HTTP run/save/edit replies recover exactly one native write and original output after reopening',async t=>{
 const dir=directory(t),authorization=grant(dir);let attempts=0;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner],
  testTransport:async body=>{attempts++;return syntheticResponse(body)}};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token;
 const command=await lock(base,token,free);
 assert.equal(await discardReply(base,token,'/general/run',command),200);
 const original=await call(base,token,'/general/sessions/'+command.requestId);
 assert.equal(original.status,'completed');
 assert.equal(await discardReply(base,token,'/general/trips',command),200);
 const list=await call(base,token,'/general/trips');
 assert.equal(list.length,1);const before=list[0],path='/general/trips/'+before.id;
 const activity=before.plan.days.flatMap(d=>d.visits).find(v=>v.kind==='place');
 const edit={tripId:before.id,baseRevision:2,activityId:activity.id,proposedStart:activity.start+15};
 const preview=await call(base,token,'/general/trips/edit-preview',edit);
 assert.equal(await discardReply(base,token,'/general/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint}),200);
 await host.close();host=open({...options,reopen:true,grant:grant(dir)});base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,'/general/run',command),original);
 const after=await call(base,token,path),expected=structuredClone(before.plan);
 expected.days.flatMap(d=>d.visits).find(v=>v.id===activity.id).start+=15;
 assert.deepEqual(after.plan,expected);assert.equal(after.revision,3);
 assert.equal((await call(base,token,'/general/trips')).length,1);
 const duplicate=await lock(base,token,free);
 assert.equal((await call(base,token,'/general/run',duplicate)).receipt.receiptId,original.receipt.receiptId);
 assert.equal(attempts,1);
});
test('two independent SQLite handles atomically reserve one receipt; a blocked estimate has no claim',async t=>{
 const dir=directory(t),authorization=grant(dir,{maxRequests:1});let attempts=0,release;
 const wait=new Promise(resolve=>{release=resolve});
 const options={testOnly:true,model,env,grant:authorization,testTransport:async body=>{attempts++;await wait;return syntheticResponse(body)}};
 const first=access(dir,options),second=access(dir,{...options,reopen:true});
 t.after(()=>{first.close();second.close()});
 const a=first.forOwner(owner),b=second.forOwner(owner),s=a.createSession(),input={...free,requestId:s.requestId},p=a.preview(input);
 a.finalize(input,p.binding);
 const pending=a.run(s.requestId,p.binding),current=await b.run(s.requestId,p.binding);
 assert.equal(current.status,'unknown_outcome');assert.equal(attempts,1);
 assert.ok(current.receipt);
 const next=b.createSession(),different={...free,destination:'مختلف',requestId:next.requestId},q=b.preview(different);
 b.finalize(different,q.binding);await assert.rejects(b.run(next.requestId,q.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
 assert.equal(b.recover(next.requestId).receipt,null);
 release();const finished=await pending;assert.equal(finished.receipt.receiptId,current.receipt.receiptId);
 assert.equal(finished.status,'completed');assert.equal(attempts,1);
});

test('meter keeps the existing default hold and accepts the general operator hold without network',async()=>{
 const reservations=[],finished=[];
 const ledger={
  reserve(provider,operation,limit,at,descriptor,hold=300000){
   reservations.push({provider,operation,limit,at,descriptor,hold});
   return {attemptId:randomUUID()};
  },
  finish(id,outcome){finished.push({id,outcome})}
 };
 const options={env:{RIHLA_OPENAI_DAILY_LIMIT:'2'},ledger,fetcher:async()=>{throw new Error('network forbidden')},
  model,descriptor:'synthetic-operator-meter'};
 const raw={output:[]};
 assert.deepEqual(await meterProviderCall('openai','discovery',options,async()=>raw),raw);
 assert.deepEqual(await meterProviderCall('openai','discovery',{...options,holdMs:960000},async()=>raw),raw);
 assert.deepEqual(reservations.map(r=>r.hold),[300000,960000]);
 assert.deepEqual(finished.map(r=>r.outcome),['response','response']);
});

function lockedRequest(api,input=free){
 const s=api.createSession(),form={...input,requestId:s.requestId},p=api.preview(form);
 api.finalize(form,p.binding);
 return {requestId:s.requestId,binding:p.binding};
}
function privateOriginal(dir,receipt){
 const path=join(dir,'general-operator-response-'+receipt.scope+'-'+receipt.receiptId+'.json');
 assert.equal(statSync(path).mode&0o777,0o600);
 return JSON.parse(readFileSync(path,'utf8'));
}
test('full wire bytes are fsynced before parsing and any response DB write; a failed transaction leaves a recoverable original',async t=>{
 const dir=directory(t),authorization=grant(dir);let attempts=0,wire;
 const options={testOnly:true,model,env,grant:authorization,testTransport:async(body,callbacks)=>{
  attempts++;const value=syntheticResponse(body);
  wire=Buffer.from(' \n'+JSON.stringify(value,null,2)+'\n ');
  callbacks.onRawResponse(wire,{httpStatus:200,providerRequestId:'req_synthetic'});
  assert.equal(privateOriginal(dir,callbacks.receipt).bodyBase64,wire.toString('base64'));
  // Prove the copy exists even before the result or diagnostic transaction.
  const row=sql.prepare('SELECT result,diagnostic FROM general_operator_requests WHERE receipt_id=?').get(callbacks.receipt.receiptId);
  assert.deepEqual({...row},{result:null,diagnostic:null});
  return value;
 }};
 let db=access(dir,options),api=db.forOwner(owner);
 const sql=new DatabaseSync(join(dir,'general-operator-test.sqlite'));t.after(()=>sql.close());
 sql.exec("CREATE TRIGGER fail_result BEFORE UPDATE OF result ON general_operator_requests BEGIN SELECT RAISE(ABORT,'simulated disk write failure'); END;");
 const command=lockedRequest(api),done=await api.run(command.requestId,command.binding);
 assert.equal(done.status,'completed');assert.equal(done.diagnostic.billingReviewRequired,true);
 assert.deepEqual(done.result.response,JSON.parse(wire));
 assert.equal(sql.prepare('SELECT result FROM general_operator_requests WHERE request_id=?').get(command.requestId).result,null);
 db.close();db=access(dir,{...options,reopen:true});t.after(()=>db.close());api=db.forOwner(owner);
 assert.deepEqual(api.recover(command.requestId).result.response,JSON.parse(wire));
 assert.deepEqual((await api.run(command.requestId,command.binding)).result.response,JSON.parse(wire));
 const duplicate=lockedRequest(api);assert.equal((await api.run(duplicate.requestId,duplicate.binding)).requestId,command.requestId);
 const next=lockedRequest(api,{...free,destination:'وجهة أخرى'});
 await assert.rejects(api.run(next.requestId,next.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
 assert.equal(api.recover(next.requestId).receipt,null);assert.equal(attempts,1);
 const saved=api.trips.save(command.requestId,command.binding);
 assert.deepEqual(api.trips.get(saved.trip.id).plan,api.result(command.requestId).claims);
});

test('incomplete billing metrics and overrun stop the remaining batch, including after restart',async t=>{
 for(const kind of ['missing-usage','missing-cached','overrun']){
  const dir=directory(t),authorization=grant(dir);let attempts=0;
  const options={testOnly:true,model,env,grant:authorization,testTransport:async body=>{
   attempts++;const raw=syntheticResponse(body);
   if(kind==='missing-usage')delete raw.usage;
   else if(kind==='missing-cached')raw.usage={input_tokens:90000000,output_tokens:200};
   else raw.usage.input_tokens=90000000;
   return raw;
  }};
  let db=access(dir,options),api=db.forOwner(owner);
  const command=lockedRequest(api),done=await api.run(command.requestId,command.binding);
  assert.equal(done.status,'completed');assert.equal(done.diagnostic.billingReviewRequired,true);
  assert.equal(done.diagnostic.budgetOverrun,kind==='overrun');
  db.close();db=access(dir,{...options,reopen:true});api=db.forOwner(owner);
  try{
   const next=lockedRequest(api,{...free,destination:'طلب مختلف'});
   await assert.rejects(api.run(next.requestId,next.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
   assert.equal(api.recover(next.requestId).receipt,null);
   assert.deepEqual((await api.run(command.requestId,command.binding)).result,done.result);
   assert.equal(attempts,1);
  }finally{db.close()}
 }
});

test('process exit immediately after archival recovers the paid-shaped response without another dispatch',async t=>{
 const dir=directory(t),authorization=grant(dir);
 const parentOptions={testOnly:true,model,env,grant:authorization,testTransport:async()=>assert.fail('second transport')};
 let db=access(dir,parentOptions),api=db.forOwner(owner);
 const command=lockedRequest(api);
 const body=buildGeneralCalibrationPreview({...free,requestId:command.requestId},{model,runId:command.binding.runId}).requestBody;
 const response=syntheticResponse(body);db.close();
 const childCode=`
  import {readFileSync,appendFileSync} from 'node:fs';
  import {join} from 'node:path';
  import {openGeneralOperatorAccess} from './server/reference-general-operator-access.mjs';
  const {dir,authorization,model,env,owner,command,response}=JSON.parse(readFileSync(0,'utf8'));
  const access=openGeneralOperatorAccess(dir,{testOnly:true,reopen:true,model,env,grant:authorization,testTransport:async(body,callbacks)=>{
   appendFileSync(join(dir,'dispatch-count'),'1',{mode:0o600});
   callbacks.onRawResponse(Buffer.from(JSON.stringify(response)),{httpStatus:200,providerRequestId:'req_crash'});
   process.exit(73);
  }});
  await access.forOwner(owner).run(command.requestId,command.binding);
 `;
 const child=spawnSync(process.execPath,['--input-type=module','-e',childCode],{cwd:new URL('../',import.meta.url),input:JSON.stringify({dir,authorization,model,env,owner,command,response}),encoding:'utf8'});
 assert.equal(child.status,73,child.stderr);
 db=access(dir,{...parentOptions,reopen:true});t.after(()=>db.close());api=db.forOwner(owner);
 const recovered=api.recover(command.requestId);
 assert.equal(recovered.status,'completed');assert.equal(recovered.diagnostic.billingReviewRequired,true);
 assert.deepEqual(recovered.result.response,response);
 assert.equal((await api.run(command.requestId,command.binding)).receipt.receiptId,recovered.receipt.receiptId);
 const duplicate=lockedRequest(api);assert.equal((await api.run(duplicate.requestId,duplicate.binding)).requestId,command.requestId);
 assert.equal(readFileSync(join(dir,'dispatch-count'),'utf8'),'1');
});

test('native transport preserves full success or error bytes before JSON parse and diagnostics, without a provider',async t=>{
 const bytes=[Buffer.from('  {"ok":true}\n'),Buffer.from('not-json'),Buffer.from('{"error":"test"}')];
 let calls=0;
 const server=createServer((req,res)=>{const i=calls++;req.resume();res.writeHead(i===2?429:200,{'x-request-id':'req_local'});res.end(bytes[i])});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 for(const [i,original] of bytes.entries()){
  const events=[],port=server.address().port;
  const result=calibrationLoopback(port,5000,value=>events.push(['diagnostic',value]),(raw,meta)=>{
   assert.deepEqual(raw,original);assert.equal(meta.providerRequestId,'req_local');events.push(['archive',raw]);
  });
  if(i===0)assert.deepEqual(await result,{ok:true});else await assert.rejects(result,{code:'PROVIDER_ERROR'});
  assert.equal(events[0][0],'archive');assert.equal(events[1][0],'diagnostic');
 }
 assert.equal(calls,3);
});

test('owner command wires the actual scoped operator to the browser launcher without submitting anything',async t=>{
 const {launchOwnerGeneralWeb,generalWebBuildEnvironment,restrictDesktopEnvironment,generalOperatorLaunchOptions}=await import('../scripts/research-general-operator-web.mjs');
 const dir=directory(t),authorization=grant(dir),options={testOnly:true,model,env,grant:authorization,testTransport:async()=>assert.fail('launcher must not submit')};
 const db=access(dir,options),api=db.forOwner(owner),command=lockedRequest(api);
 let exportDir,launched=0,report;
 await launchOwnerGeneralWeb(db,{owner,requestId:command.requestId,executablePath:'/chrome',recoveryOnly:true,testOnly:true},{exportSite:path=>{exportDir=path},report:value=>{report=value},
  launch:async(path,settings)=>{
   launched++;assert.equal(path,exportDir);assert.equal(settings.access,db);
   assert.equal(settings.owner,owner);assert.equal(settings.requestId,command.requestId);
   assert.equal(settings.executablePath,'/chrome');assert.equal(settings.recoveryOnly,true);assert.equal(settings.testOnly,true);assert.equal(settings.access.forOwner(owner).recover(settings.requestId).receipt,null);
  }});
 assert.equal(launched,1);assert.match(report,new RegExp(command.requestId));
 assert.throws(()=>statSync(exportDir),{code:'ENOENT'});
 const reopened=access(dir,{...options,reopen:true});t.after(()=>reopened.close());
 assert.equal(reopened.forOwner(owner).recover(command.requestId).status,'preview_locked');
 const secrets={PATH:'/usr/bin',HOME:'/tmp',OPENAI_API_KEY:'fake',RIHLA_OPENAI_RATES_JSON:'fake',EXPO_PUBLIC_RIHLA_API_BASE:'https://example.invalid',RIHLA_GENERAL_OPERATOR_LIVE:'1'};
 assert.deepEqual(generalWebBuildEnvironment(secrets),{CI:'true',EXPO_NO_TELEMETRY:'1',EXPO_OFFLINE:'1',EXPO_NO_DOTENV:'1',EXPO_PUBLIC_RIHLA_APP_MODE:'traveler-general',PATH:'/usr/bin',HOME:'/tmp'});
 restrictDesktopEnvironment(secrets);assert.deepEqual(secrets,{PATH:'/usr/bin',HOME:'/tmp'});
 const settings={CHROME_BIN:'/chrome',RIHLA_PLAN_MODEL:model,RIHLA_GENERAL_OWNER_ID:owner};
 const testSettings=generalOperatorLaunchOptions(['--test',dir,command.requestId],{...settings,OPENAI_API_KEY:'must-not-copy'});
 assert.equal(testSettings.options.testOnly,true);assert.equal(testSettings.options.reopen,true);
 assert.equal(testSettings.options.env.OPENAI_API_KEY,undefined);assert.equal(testSettings.options.grant.scope,'operator_test');
 assert.throws(()=>generalOperatorLaunchOptions(['--live',dir],settings));
 writeFileSync(join(dir,'general-operator.sqlite'),'not opened by this options test',{mode:0o600});
 const recover=generalOperatorLaunchOptions(['--recover',dir,command.requestId],settings);
 assert.equal(recover.options.recoveryOnly,true);assert.equal(recover.options.reopen,true);
 assert.equal(recover.options.env.OPENAI_API_KEY,undefined);
 assert.throws(()=>generalOperatorLaunchOptions(['--test',dir],settings),{code:'GENERAL_OPERATOR_LAUNCH_INVALID'});
});

test('complete wire response survives BEGIN EXCLUSIVE blocking even reads, and restart never dispatches again',async t=>{
 const dir=directory(t),authorization=grant(dir);let attempts=0,wire,archivedWhileLocked=false,readBlocked=false;
 const path=join(dir,'general-operator-test.sqlite');
 const options={testOnly:true,model,env,grant:authorization,testTransport:async(body,callbacks)=>{
  attempts++;const value=syntheticResponse(body);
  wire=Buffer.from(' \n'+JSON.stringify(value,null,2)+'\n ');
  sql.exec('BEGIN EXCLUSIVE');
  try{
   assert.throws(()=>probe.prepare('SELECT request_id FROM general_operator_requests').all(),/locked/);
   readBlocked=true;
   callbacks.onRawResponse(wire,{httpStatus:200,providerRequestId:'req_exclusive'});
   assert.equal(privateOriginal(dir,callbacks.receipt).bodyBase64,wire.toString('base64'));
   archivedWhileLocked=true;
   // Keep the real exclusive lock through the attempted result write.
   callbacks.onResponse(value);
   assert.fail('result write cannot succeed during the exclusive lock');
  }finally{sql.exec('ROLLBACK')}
 }};
 let db=access(dir,options),api=db.forOwner(owner);
 const sql=new DatabaseSync(path),probe=new DatabaseSync(path);
 probe.exec('PRAGMA busy_timeout=0');
 t.after(()=>{sql.close();probe.close()});
 const command=lockedRequest(api),done=await api.run(command.requestId,command.binding);
 assert.equal(readBlocked,true);assert.equal(archivedWhileLocked,true);
 assert.equal(done.status,'completed');assert.equal(done.diagnostic.billingReviewRequired,true);
 assert.equal(sql.prepare('SELECT result FROM general_operator_requests WHERE request_id=?').get(command.requestId).result,null);
 db.close();db=access(dir,{...options,reopen:true});t.after(()=>db.close());api=db.forOwner(owner);
 assert.deepEqual(api.recover(command.requestId).result.response,JSON.parse(wire));
 assert.equal((await api.run(command.requestId,command.binding)).receipt.receiptId,done.receipt.receiptId);
 const duplicate=lockedRequest(api);assert.equal((await api.run(duplicate.requestId,duplicate.binding)).requestId,command.requestId);
 const next=lockedRequest(api,{...free,destination:'طلب تالٍ مختلف'});
 await assert.rejects(api.run(next.requestId,next.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
 assert.equal(api.recover(next.requestId).receipt,null);assert.equal(attempts,1);
});

test('connection diagnostics retain the exact metered attempt, failed cost is unknown, four archived responses replay read-only',async t=>{
 const {openUsageLedger}=await import('../server/provider-usage.mjs');
 const {readGeneralOperatorStore}=await import('../scripts/research-general-operator-readback.mjs');
 const dir=directory(t),usagePath=join(dir,'general-operator-usage.sqlite');
 writeFileSync(usagePath,'',{mode:0o600});
 const meter=openUsageLedger(usagePath),authorization=grant(dir);
 const server=createServer(req=>req.socket.destroy());
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 let attempts=0;
 const config={testOnly:true,model,env,grant:authorization,testTransport:async(body,callbacks)=>{
  attempts++;
  return meterProviderCall('openai','discovery',{env:{...env,RIHLA_OPENAI_DAILY_LIMIT:'20'},ledger:meter,
   fetcher:async()=>assert.fail('external network forbidden'),model,descriptor:JSON.stringify(body),onMeterAttempt:callbacks.onMeterAttempt},async()=>{
   if(attempts===5)return calibrationLoopback(server.address().port,5000,callbacks.onDiagnostic,callbacks.onRawResponse);
   const response=syntheticResponse(body),bytes=Buffer.from(' \n'+JSON.stringify(response)+'\n ');
   callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:'req_synthetic'});
   callbacks.onResponse(response);
   return response;
  });
 }};
 let db=access(dir,config),api=db.forOwner(owner);
 const completed=[];
 for(const {input} of forms.slice(0,4)){
  const cmd=lockedRequest(api,input),done=await api.run(cmd.requestId,cmd.binding);
  assert.equal(done.status,'completed');assert.equal(done.review.canSave,true);
  completed.push({cmd,done,copy:privateOriginal(dir,done.receipt)});
 }
 const cmd=lockedRequest(api,forms[4].input),failed=await api.run(cmd.requestId,cmd.binding);
 assert.equal(failed.status,'unknown_outcome');assert.equal(failed.diagnostic.outcome,'transport_error');
 assert.equal(failed.diagnostic.failureStage,'awaiting_headers');assert.equal(failed.diagnostic.transportErrorCode,'ECONNRESET');
 assert.equal(failed.diagnostic.billingReviewRequired,true);assert.ok(failed.diagnostic.usageAttemptId);
 db.close();meter.close();
 const operatorPath=join(dir,'general-operator-test.sqlite');
 const beforeDb=readFileSync(operatorPath),beforeUsage=readFileSync(usagePath);
 const rows=readGeneralOperatorStore(dir,owner,{testOnly:true}).claims;
 assert.deepEqual(readFileSync(operatorPath),beforeDb);
 assert.deepEqual(readFileSync(usagePath),beforeUsage);
 assert.equal(rows.length,5);
 for(const {done,copy} of completed){
  const row=rows.find(r=>r.receiptId===done.receipt.receiptId);
  assert.equal(row.review.canSave,true);assert.equal(row.original.sha256,copy.bodySha256);
  assert.deepEqual(privateOriginal(dir,done.receipt),copy);
  assert.equal(row.usage.association,'receipt_attempt_id');assert.ok(row.estimatedReportedUsd>0);
  assert.ok(row.case);
 }
 const lost=rows.find(r=>r.receiptId===failed.receipt.receiptId);
 assert.equal(lost.original,null);assert.equal(lost.review,null);assert.equal(lost.estimatedReportedUsd,null);
 assert.equal(lost.usage.association,'receipt_attempt_id');assert.equal(lost.usage.event.outcome,'failed');
 assert.equal(lost.usage.event.estimated_usd,null);assert.equal(lost.case,'CAL-13');
 assert.equal(readGeneralOperatorStore(dir,other,{testOnly:true}).claims.length,0);
 assert.throws(()=>readGeneralOperatorStore(dir,other,{testOnly:true,requestIds:[cmd.requestId]}));
 // The older ledger did not store the exact attempt ID. Retain the
 // historical uncertainty rather than attributing a time match as proven.
 const sql=new DatabaseSync(operatorPath);
 try{
  const old=structuredClone(failed.diagnostic);delete old.usageAttemptId;
  sql.prepare('UPDATE general_operator_requests SET diagnostic=?,diagnostic_hash=? WHERE request_id=?').run(JSON.stringify(old),jsonHash(old),cmd.requestId);
 }finally{sql.close()}
 const historical=readGeneralOperatorStore(dir,owner,{testOnly:true,requestIds:[cmd.requestId]}).claims[0];
 assert.equal(historical.usage.association,'time_window_only');assert.equal(historical.estimatedReportedUsd,null);
 db=access(dir,{...config,reopen:true,testTransport:async()=>assert.fail('no retry')});api=db.forOwner(owner);
 try{
  assert.equal((await api.run(cmd.requestId,cmd.binding)).receipt.receiptId,failed.receipt.receiptId);
  const next=lockedRequest(api,forms[5].input);
  await assert.rejects(api.run(next.requestId,next.binding),{code:'GENERAL_OPERATOR_BUDGET_EXCEEDED'});
 }finally{db.close()}
 assert.equal(attempts,5);
});

test('archive and body failure stages are different without reporting a fabricated provider cost',async t=>{
 const server=createServer((req,res)=>{
  req.resume();
  res.writeHead(200,{'x-request-id':'req_local','Content-Length':200});
  res.flushHeaders();res.write('partial');
  setTimeout(()=>res.destroy(),30);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
 let diagnostic;
 await assert.rejects(calibrationLoopback(server.address().port,5000,v=>{diagnostic=v},()=>assert.fail('incomplete body must not archive')),{code:'PROVIDER_ERROR'});
 assert.equal(diagnostic.failureStage,'reading_body');assert.equal(diagnostic.httpStatus,200);assert.equal(diagnostic.providerRequestId,'req_local');
});

test('operator: a destination with no dates or traveler count spends at most one test transport attempt, preserves proposal and recovers unchanged',async t=>{
 const dir=directory(t),input={destination:'وجهة حرة بلا تاريخ'},authorization=grant(dir,{maxRequests:1});
 const proposal={startDate:'2027-06-05',endDate:'2027-06-07',durationDays:3,reason:'اختيار اصطناعي للفترة'};
 let attempts=0,original;
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],
  testTransport:async body=>{
   attempts++;
   const context=JSON.parse(body.input);
   assert.equal(context.startDate,null);assert.equal(context.endDate,null);assert.equal(context.travelers,null);
   assert.equal(body.text.format.name,'rihla_reference_general_flexible_v4');
   // Only the artificial responder constructs the synthetic proposed interval.
   original=syntheticResponse({...body,input:JSON.stringify({...context,startDate:proposal.startDate,endDate:proposal.endDate})});
   const part=original.output[1].content[0];
   part.text=JSON.stringify({...JSON.parse(part.text),dateProposal:proposal});
   return original;
  }};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token,wrong=host.accounts[1].token;
 const command=await lock(base,token,input);
 await call(base,wrong,'/general/run',command,404);
 await Promise.all([call(base,token,'/general/run',command),call(base,token,'/general/run',command)]);
 const done=await call(base,token,'/general/sessions/'+command.requestId);
 assert.equal(done.status,'completed');assert.equal(done.networkExecuted,false);
 assert.deepEqual(done.review.dateProposal,proposal);assert.equal(attempts,1);
 const resultPath='/general/sessions/'+command.requestId+'/result',result=await call(base,token,resultPath);
 assert.deepEqual(result.response,original);assert.deepEqual(result.context.input,{...input,requestId:command.requestId});
 assert.deepEqual(result.claims.dateProposal,proposal);
 const saved=await call(base,token,'/general/trips',{...command,intent:'draft'}),path='/general/trips/'+saved.trip.id;
 const trip=await call(base,token,path);
 assert.equal(trip.readiness,'draft');assert.deepEqual(trip.dateProposal,proposal);assert.equal(trip.startDate,proposal.startDate);
 assert.equal(trip.endDate,proposal.endDate);assert.deepEqual(trip.plan,result.claims);
 const duplicate=await lock(base,token,input);
 assert.equal((await call(base,token,'/general/run',duplicate)).requestId,command.requestId);
 await host.close();
 host=open({directory:dir,testOnly:true,reopen:true,recoveryOnly:true,model:'changed',owners:[owner,other]});
 base=await host.listen();token=host.accounts[0].token;
 assert.deepEqual(await call(base,token,'/general/run',command),done);
 assert.deepEqual(await call(base,token,resultPath),result);assert.deepEqual(await call(base,token,path),trip);
 assert.equal(attempts,1);
});

test('flexible operator holds one UTC reference through midnight and reuses the original receipt across a fresh session on the next day',async t=>{
 const dir=directory(t),input={destination:'وجهة مرنة عبر منتصف الليل'},initial=Date.parse('2027-05-20T23:59:00Z');
 let at=initial,attempts=0;
 const authorization=grant(dir,{approvedAt:initial-60000,expiresAt:initial+86400000,maxRequests:2});
 const proposal={startDate:'2027-06-05',endDate:'2027-06-07',durationDays:3,reason:'اختبار مرجع التاريخ'};
 const options={testOnly:true,model,env,grant:authorization,clock:()=>at,testTransport:async body=>{
  attempts++;
  const context=JSON.parse(body.input);
  assert.equal(context.requestReferenceDate,'2027-05-20');
  const response=syntheticResponse({...body,input:JSON.stringify({...context,startDate:proposal.startDate,endDate:proposal.endDate})});
  const part=response.output[1].content[0];part.text=JSON.stringify({...JSON.parse(part.text),dateProposal:proposal});
  return response;
 }};
 let db=access(dir,options);try{
  let api=db.forOwner(owner),session=api.createSession(),form={...input,requestId:session.requestId};
  const p=api.preview(form);at+=120000;
  assert.deepEqual(api.preview(form),p);
  const f=api.finalize(form,p.binding);
  const done=await api.run(session.requestId,f.binding);
  assert.equal(done.status,'completed');assert.equal(done.review.canApprove,true);
  db.close();db=access(dir,{...options,reopen:true});api=db.forOwner(owner);
  const c=lockedRequest(api,input);
  assert.notEqual(c.binding.requestFingerprint,f.binding.requestFingerprint);
  const duplicate=await api.run(c.requestId,c.binding);
  assert.equal(duplicate.receipt.receiptId,done.receipt.receiptId);assert.equal(duplicate.requestId,done.requestId);
  assert.deepEqual(api.recover(c.requestId),duplicate);assert.equal(attempts,1);
  assert.equal(api.result(done.requestId).context.input.destination,input.destination);
  const otherInput=lockedRequest(api,{...input,destination:'وجهة مختلفة'});
  assert.notEqual(otherInput.binding.requestFingerprint,c.binding.requestFingerprint);
  const alien=db.forOwner(other);
  assert.throws(()=>alien.recover(done.requestId));
 }finally{db.close()}
});

test('flexible unknown-outcome receipt is not dispatched again on a later UTC date',async t=>{
 const dir=directory(t),input={destination:'وجهة مرنة مع انقطاع'},createdAt=Date.parse('2027-05-20T23:59:00Z');
 let at=createdAt,attempts=0;
 const authorization=grant(dir,{approvedAt:createdAt-60000,expiresAt:createdAt+86400000,maxRequests:2});
 const options={testOnly:true,model,env,grant:authorization,clock:()=>at,testTransport:async()=>{
  attempts++;throw Object.assign(new Error('synthetic transport lost'),{code:'ECONNRESET'});
 }};
 let db=access(dir,options);try{
  let api=db.forOwner(owner),first=lockedRequest(api,input),lost=await api.run(first.requestId,first.binding);
  assert.equal(lost.status,'unknown_outcome');assert.ok(lost.receipt);
  db.close();at+=120000;db=access(dir,{...options,reopen:true});api=db.forOwner(owner);
  const next=lockedRequest(api,input);
  assert.notEqual(next.binding.requestFingerprint,first.binding.requestFingerprint);
  const duplicate=await api.run(next.requestId,next.binding);
  assert.equal(duplicate.status,'unknown_outcome');assert.equal(duplicate.requestId,lost.requestId);
  assert.equal(duplicate.receipt.receiptId,lost.receipt.receiptId);assert.equal(attempts,1);
 }finally{db.close()}
});

test('operator HTTP: multiline description only preserves unknown destination and an independent model proposal through save, edit, approval and restart',async t=>{
 const dir=directory(t),createdAt=Date.parse('2027-05-20T23:59:00Z');
 let at=createdAt,attempts=0,original;
 const preferences='أريد اقتراح وجهة مريحة.\n'+('أفضل الطبيعة وزيارات ثقافية ومشيًا خفيفًا.\r\n').repeat(10);
 const fixed={date:'2027-06-06',title:'موعد محفوظ',place:'مكان الموعد',start:900,duration:60};
 const input={travelerScenario:{preferences},fixedAppointments:[fixed]};
 const proposal={startDate:'2027-06-05',endDate:'2027-06-07',durationDays:3,reason:'فترة مقترحة اصطناعيًا'};
 const city='وجهة اختارها الناقل الاصطناعي';
 const authorization=grant(dir,{approvedAt:createdAt-60000,expiresAt:createdAt+86400000,maxRequests:2});
 const options={directory:dir,testOnly:true,model,env,grant:authorization,owners:[owner,other],clock:()=>at,
  testTransport:async body=>{
   attempts++;
   const context=JSON.parse(body.input);
   assert.equal(context.destination,null);assert.equal(context.origin,null);
   assert.equal(context.startDate,null);assert.equal(context.endDate,null);
   assert.equal(context.travelerScenario.preferences,preferences);
   original=syntheticResponse({...body,input:JSON.stringify({...context,destination:city,startDate:proposal.startDate,endDate:proposal.endDate})});
   const part=original.output[1].content[0];
   part.text=JSON.stringify({...JSON.parse(part.text),dateProposal:proposal});
   return original;
  }};
 let host=open(options);t.after(()=>host.close());
 let base=await host.listen(),token=host.accounts[0].token,wrong=host.accounts[1].token;
 const command=await lock(base,token,input);
 await call(base,wrong,'/general/run',command,404);
 const [a,b]=await Promise.all([call(base,token,'/general/run',command),call(base,token,'/general/run',command)]);
 assert.equal(a.receipt.receiptId,b.receipt.receiptId);assert.equal(attempts,1);
 const done=await call(base,token,'/general/sessions/'+command.requestId);
 assert.equal(done.status,'completed');assert.equal(done.review.canApprove,true);assert.equal(done.networkExecuted,false);
 const resultPath='/general/sessions/'+command.requestId+'/result',result=await call(base,token,resultPath);
 assert.deepEqual(result.response,original);assert.deepEqual(result.context.input,{...input,requestId:command.requestId});
 assert.equal(result.claims.journey.stops[0].city,city);
 const draft={...command,intent:'draft'},saved=await call(base,token,'/general/trips',draft);
 const path='/general/trips/'+saved.trip.id,trip=await call(base,token,path);
 assert.equal(trip.destination,null);assert.equal(trip.readiness,'draft');assert.deepEqual(trip.dateProposal,proposal);
 assert.deepEqual(trip.plan,result.claims);await call(base,wrong,path,undefined,404);
 const visits=trip.plan.days.flatMap(d=>d.visits),flex=visits.find(v=>v.kind==='place'),protectedVisit=visits.find(v=>v.kind==='protected');
 const edit={tripId:trip.id,baseRevision:2,activityId:flex.id,proposedStart:flex.start+15};
 await call(base,token,'/general/trips/edit-preview',{...edit,activityId:protectedVisit.id},409);
 const preview=await call(base,token,'/general/trips/edit-preview',edit);
 await call(base,token,'/general/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 await call(base,token,'/general/trips',{...command,intent:'approve',baseRevision:3});
 const after=await call(base,token,path),expected=structuredClone(trip.plan);
 expected.days.flatMap(d=>d.visits).find(v=>v.id===flex.id).start+=15;
 assert.deepEqual(after.plan,expected);assert.equal(after.destination,null);assert.equal(after.readiness,'conditional');
 assert.deepEqual(await call(base,token,resultPath),result);
 await host.close();at+=120000;host=open({...options,reopen:true});
 base=await host.listen();token=host.accounts[0].token;
 const duplicate=await lock(base,token,input);
 assert.notEqual(duplicate.binding.requestFingerprint,command.binding.requestFingerprint);
 const same=await call(base,token,'/general/run',duplicate);
 assert.equal(same.receipt.receiptId,done.receipt.receiptId);assert.equal(same.requestId,done.requestId);
 assert.deepEqual(await call(base,token,path),after);assert.deepEqual(await call(base,token,resultPath),result);
 assert.equal(attempts,1);
});

test('readback associates a receipt-bound metered attempt even after another owner claims a request',async t=>{
 const {openUsageLedger}=await import('../server/provider-usage.mjs');
 const {readGeneralOperatorStore}=await import('../scripts/research-general-operator-readback.mjs');
 const dir=directory(t),usagePath=join(dir,'general-operator-usage.sqlite');
 writeFileSync(usagePath,'',{mode:0o600});
 const meter=openUsageLedger(usagePath);
 let at=now,attempts=0,firstId,secondId;
 const clock=()=>at;
 let firstClaimed,releaseFirst;
 const entered=new Promise(resolve=>{firstClaimed=resolve});
 const release=new Promise(resolve=>{releaseFirst=resolve});
 const transport=which=>async(body,callbacks)=>{
  if(which==='first'){firstClaimed();await release}
  attempts++;
  return meterProviderCall('openai','discovery',{env:{...env,RIHLA_OPENAI_DAILY_LIMIT:'20'},ledger:meter,
   fetcher:async()=>assert.fail('external network forbidden'),model,descriptor:JSON.stringify(body),clock,onMeterAttempt:id=>{
    if(which==='first')firstId=id;else secondId=id;
    callbacks.onMeterAttempt(id);
   }},async()=>{
    const response=syntheticResponse(body);
    callbacks.onRawResponse(Buffer.from(JSON.stringify(response)),{httpStatus:200,providerRequestId:'req_synthetic'});
    callbacks.onResponse(response);
    return response;
   });
 };
 const authorization=grant(dir);
 const first=access(dir,{testOnly:true,model,env,grant:authorization,clock,testTransport:transport('first')});
 const firstApi=first.forOwner(owner),a=lockedRequest(firstApi,forms[0].input);
 const firstRun=firstApi.run(a.requestId,a.binding);
 let second,b,doneA,doneB;
 try{
  await Promise.race([entered,firstRun.then(()=>assert.fail('first claim did not enter transport'))]);
  at+=100;
  second=access(dir,{testOnly:true,reopen:true,model,env,grant:grant(dir,{ownerId:other}),clock,testTransport:transport('second')});
  const secondApi=second.forOwner(other);
  b=lockedRequest(secondApi,forms[1].input);doneB=await secondApi.run(b.requestId,b.binding);
  at+=100;releaseFirst();doneA=await firstRun;
 }finally{releaseFirst();await firstRun;second?.close();first.close();meter.close()}
 assert.equal(attempts,2);
 assert.equal(doneA.status,'completed');assert.equal(doneB.status,'completed');
 assert.notEqual(firstId,secondId);
 assert.equal(doneA.diagnostic.usageAttemptId,firstId);assert.equal(doneB.diagnostic.usageAttemptId,secondId);
 const operatorPath=join(dir,'general-operator-test.sqlite'),beforeDb=readFileSync(operatorPath),beforeUsage=readFileSync(usagePath);
 const beforeArchives=[privateOriginal(dir,doneA.receipt),privateOriginal(dir,doneB.receipt)];
 const rowsA=readGeneralOperatorStore(dir,owner,{testOnly:true}).claims,rowsB=readGeneralOperatorStore(dir,other,{testOnly:true}).claims;
 assert.equal(rowsA.length,1);assert.equal(rowsB.length,1);
 const [rowA]=rowsA,[rowB]=rowsB;
 assert.equal(rowA.requestId,a.requestId);assert.equal(rowB.requestId,b.requestId);
 assert.equal(rowA.usage.association,'receipt_attempt_id');assert.equal(rowA.usage.event.id,firstId);
 assert.equal(rowB.usage.association,'receipt_attempt_id');assert.equal(rowB.usage.event.id,secondId);
 assert.ok(rowA.usage.event.started_at>doneB.receipt.issuedAt);
 assert.ok(rowA.usage.event.estimated_usd>0);assert.ok(rowB.usage.event.estimated_usd>0);
 assert.deepEqual(readFileSync(operatorPath),beforeDb);assert.deepEqual(readFileSync(usagePath),beforeUsage);
 assert.deepEqual([privateOriginal(dir,doneA.receipt),privateOriginal(dir,doneB.receipt)],beforeArchives);
 // Exact identity is not a reason to accept a timestamp outside its own
 // receipt window, or fall back to a different attempt's price.
 const outOfBounds=[doneA.receipt.issuedAt-1,doneA.receipt.issuedAt+authorization.timeoutMs+60000];
 for(const started of outOfBounds){
  const sql=new DatabaseSync(usagePath);
  try{sql.prepare('UPDATE usage_events SET started_at=? WHERE id=?').run(started,firstId)}finally{sql.close()}
  const [invalid]=readGeneralOperatorStore(dir,owner,{testOnly:true}).claims;
  assert.deepEqual(invalid.usage,{association:'attempt_not_found',event:null,candidates:0});
 }
});

test('historical V5 operator save, edit and explicit approval refresh the same pending booking revision',async t=>{
 const dir=directory(t),destination='وجهة اختبار الحجوزات',form={...free,destination};let calls=0;
 const host=open({directory:dir,testOnly:true,model,env,grant:grant(dir),owners:[owner,other],
  testTransport:async body=>{calls++;return syntheticResponse(body)}});
 t.after(()=>host.close());
 const base=await host.listen(),token=host.accounts[0].token;
 const path=join(dir,'general-operator-test.sqlite'),domain='mail.rihla.invalid';
 const sessions=openSessions(path);sessions.provision(owner);
 const store=openOwnedStore(path,{ownerId:owner}),db=new DatabaseSync(path);
 t.after(()=>{db.close();store.close();sessions.close()});
 const recipient=store.issueBookingMailAlias(null,domain).address;
 const markup={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'V5-SYNTHETIC',reservationStatus:'ReservationConfirmed',
  reservationFor:{'@type':'Hotel',name:'Synthetic stay',address:{addressLocality:destination}},checkinTime:form.startDate,checkoutTime:form.endDate};
 assert.equal(ingestBookingMail(db,{recipient,deliveryId:'v5-hotel',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key:Buffer.alloc(32,7),prepareAssociations:true}).added,1);
 const association=()=>store.listBookingInboxItems()[0].association;
 assert.equal(association().state,'unmatched');
 const command=await lock(base,token,form);await call(base,token,'/general/run',command);
 const original=await call(base,token,'/general/sessions/'+command.requestId+'/result');
 const saved=await call(base,token,'/general/trips',{...command,intent:'draft'}),tripId=saved.trip.id;
 const expected=revision=>({state:'auto_linked_needs_review',candidates:[{tripId,baseRevision:revision,reason:'lodging_overlap'}],issues:[],reviewRequired:true,associationRevision:revision});
 assert.deepEqual(association(),expected(2));
 const trip=await call(base,token,'/general/trips/'+tripId),flex=trip.plan.days.flatMap(d=>d.visits).find(v=>v.kind==='place');
 const edit={tripId,baseRevision:2,activityId:flex.id,proposedStart:flex.start+15};
 const preview=await call(base,token,'/general/trips/edit-preview',edit);
 await call(base,token,'/general/trips/edit-approve',{command:edit,previewFingerprint:preview.previewFingerprint});
 assert.deepEqual(association(),expected(3));
 const approve={...command,intent:'approve',baseRevision:3};
 const receipt=await call(base,token,'/general/trips',approve);
 assert.deepEqual(association(),expected(4));
 assert.deepEqual(await call(base,token,'/general/trips',approve),receipt);
 assert.deepEqual(association(),expected(4));
 assert.deepEqual(await call(base,token,'/general/sessions/'+command.requestId+'/result'),original);
 assert.equal(calls,1);
});
