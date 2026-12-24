import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createGeneralOperatorWebServer as open} from '../server/reference-general-rehearsal-web.mjs';
import {openGeneralOperatorAccess as access} from '../server/reference-general-operator-access.mjs';
import {prepareGeneralOperatorBatch} from '../server/reference-general-operator-budget.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {openGeneralCalibrationRehearsalLedger} from '../server/reference-general-rehearsal-ledger.mjs';
import {meterProviderCall} from '../server/provider-meter.mjs';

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
 const count=(Date.parse(context.endDate)-Date.parse(context.startDate))/86400000+1-(dateLine?1:0);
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
  back={...back,segment:mainSegment('back','return','stop0','return_city','2027-04-13T18:00:00-10:00','2027-04-14T22:00:00+09:00',540)};
 }
 return {schemaVersion:4,result:'plan',question:null,days,journey:{origin,returnCity,stops,outbound,return:back,intercity,lodging:[],dayBindings,
  pendingTravelDates:dateLine?[context.endDate]:[],estimatedTotalCost:null}};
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
