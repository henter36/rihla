import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {checkedSnapshot,jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {generalSnapshotDuplicateKey} from '../server/reference-general-flexible-identity.mjs';
import {openGeneralOperatorLedger} from '../server/reference-general-operator-ledger.mjs';

const owner='conversion-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const form={destination:'PRIVATE DESTINATION',startDate:'2027-06-01',durationDays:3,
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},travelerScenario:{preferences:'PRIVATE WISH',totalBudget:{amount:5000,currency:'SAR'}},
 fixedAppointments:[{date:'2027-06-02',title:'PRIVATE FIXED',place:'PRIVATE MUSEUM',start:600,duration:60}]};
const proposal={startDate:'2027-06-01',endDate:'2027-06-03',reason:'PRIVATE MODEL SUGGESTION'};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(n=>!n.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));
const readOnly=directory=>openGeneralOperatorAccess(directory,{testOnly:true,model,reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
async function setup(t,{source=form,edit=true,optionEdits=false}={}){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-date-conversion-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,
  decisionRef:model,model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:1,
  perRequestMicros:10000000,totalMicros:10000000,inputTokenAllowance:500000,timeoutMs:900000,
  requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0;
 const access=openGeneralOperatorAccess(directory,{testOnly:true,model,grant,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{
   calls++;
   const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0],answer=JSON.parse(part.text);
   answer.period=proposal;
   if(optionEdits){
    const context=JSON.parse(body.input);
    const dated=syntheticTravelerAnswer({...body,input:JSON.stringify({...context,endDate:proposal.endDate})});
    answer.lodging=JSON.parse(dated.output[0].content[0].text).lodging;
    const day=answer.days[0],activity=day.schedule.find(item=>item.title==='زيارة مرنة تجريبية');
    day.optionalIdeas=[{...activity,title:'PRIVATE REPLACEMENT',start:null,end:null,evidence:[{claim:'PRIVATE SOURCE',basis:'published',url:'https://example.test/info',excerpt:'PRIVATE EXCERPT',observedAt:'2026-12-01'}]}];
   }
   if(!source.destination)answer.stops=[{city:'PRIVATE MODEL CITY',country:null,zone:null,arrivalDate:proposal.startDate,departureDate:proposal.endDate}];
   part.text=JSON.stringify(answer);
   callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
   return raw;
  }});
 try{
  const api=access.forOwner(owner),requestId=api.createSession().requestId,input={...source,requestId};
  const preview=api.preview(input);api.finalize(input,preview.binding);
  const state=await api.run(requestId,preview.binding);assert.equal(state.status,'completed');
  const {trip:{id}}=api.trips.save(requestId,state.binding,'draft');
  let trip=api.trips.get(id);
  if(edit){
   const choice=trip.choices[0];assert.ok(choice);
   const command={tripId:id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
   const preview=api.trips.previewEdit(command);api.trips.approveEdit(command,preview.previewFingerprint);
   trip=api.trips.get(id);
  }
  if(optionEdits){
   const action=details=>{
    const command={tripId:id,baseRevision:trip.revision,...details};
    const preview=api.trips.previewEdit(command);api.trips.approveEdit(command,preview.previewFingerprint);trip=api.trips.get(id);
   };
   action({kind:'select_travel',targetId:trip.view.outbound.id,optionId:trip.view.outbound.alternatives[0].id});
   action({kind:'select_lodging',targetId:trip.view.lodging[0].id,optionId:trip.view.lodging[0].options[1].id});
   const choice=trip.activityChoices.find(item=>item.optionIds.length);
   action({kind:'replace_activity',activityId:choice.activityId,optionId:choice.optionIds[0]});
   action({kind:'remove_activity',activityId:choice.activityId});
  }
  const target=api.createSession().requestId,second=api.createSession().requestId,locked=api.createSession().requestId;
  const lockedInput={requestId:locked,destination:'OTHER PRIVATE',startDate:'2027-06-01',endDate:'2027-06-03'};
  api.finalize(lockedInput,api.preview(lockedInput).binding);
  const foreign=access.forOwner('foreign-owner').createSession().requestId;
  return {directory,trip,requestId,target,second,locked,foreign,grant,calls:()=>calls,
   command:{tripId:id,baseRevision:trip.revision,requestId:target,startDate:'2027-06-01',endDate:'2027-06-04'}};
 }finally{access.close()}
}

test('prepares explicit dates on the edited owned draft without dispatching, locking or changing it',async t=>{
 const f=await setup(t),before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 let candidate;
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner);
  candidate=api.trips.prepareDateConversion(f.command);
  assert.equal(candidate.version,1);assert.equal(candidate.status,'date_conversion_prepared');
  assert.deepEqual(candidate.selection,{confirmed:{startDate:'2027-06-01',endDate:null},chosen:{startDate:'2027-06-01',endDate:'2027-06-04'},
   changedKnownDates:[],previousDurationDays:3,durationDays:4,suggested:proposal});
  assert.deepEqual(candidate.input,{...form,requestId:f.target,startDate:'2027-06-01',endDate:'2027-06-04',durationDays:4});
  assert.equal(candidate.source.tripId,f.trip.id);assert.equal(candidate.source.baseRevision,3);
  assert.equal(candidate.source.requestId,f.requestId);assert.equal(candidate.source.archiveSha256,f.trip.archiveSha256);
  assert.equal(candidate.source.receiptId,f.trip.receiptId);assert.equal(candidate.source.requestFingerprint,f.trip.requestFingerprint);
  assert.equal(candidate.target.requestId,f.target);
  assert.deepEqual(candidate.priorPlan,{view:f.trip.view,review:f.trip.review});
  assert.equal(candidate.dispatchApproved,false);assert.equal(candidate.networkExecuted,false);assert.equal(candidate.bookingExecuted,false);
  assert.equal(Object.hasOwn(candidate,'requestBody'),false);
  assert.equal(api.recover(f.target).status,'session_open');assert.equal(api.recover(f.target).receipt,null);
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);assert.deepEqual(api.trips.list(),[f.trip]);
  const changed=api.trips.prepareDateConversion({...f.command,startDate:'2027-06-02'});
  assert.deepEqual(changed.selection.changedKnownDates,['startDate']);
  assert.equal(changed.selection.durationDays,3);assert.notEqual(changed.candidateFingerprint,candidate.candidateFingerprint);
 }finally{access.close()}
 const reopened=readOnly(f.directory);
 try{assert.deepEqual(reopened.forOwner(owner).trips.prepareDateConversion(f.command),candidate)}
 finally{reopened.close()}
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);assert.deepEqual(contents(f.directory),before);
});

test('source ownership, exact revision, fresh target and protected dates are enforced without any write',async t=>{
 const f=await setup(t),before=contents(f.directory);
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),prepare=command=>api.trips.prepareDateConversion(command);
  assert.throws(()=>access.forOwner('foreign-owner').trips.prepareDateConversion({...f.command,requestId:f.foreign}),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,requestId:f.foreign}),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,requestId:randomUUID()}),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.throws(()=>prepare({...f.command,baseRevision:2}),{code:'REFERENCE_CONVERSION_STALE'});
  for(const requestId of [f.requestId,f.locked])assert.throws(()=>prepare({...f.command,requestId}),{code:'REFERENCE_CONVERSION_TARGET_UNAVAILABLE'});
  for(const changed of [{startDate:'2027-02-29'},{endDate:'2027-05-31'},{owner:'foreign-owner'},{priorPlan:{}}]){
   assert.throws(()=>prepare({...f.command,...changed}),{code:'REFERENCE_CONVERSION_INVALID'});
  }
  assert.throws(()=>prepare({...f.command,startDate:'2027-06-03'}),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('free description without origin or dates keeps GPT proposed values separate from new explicit input',async t=>{
 const source={travelerScenario:{preferences:'PRIVATE FREE REQUEST'}},f=await setup(t,{source,edit:false});
 const before=contents(f.directory),access=readOnly(f.directory);
 try{
  const candidate=access.forOwner(owner).trips.prepareDateConversion(f.command);
  assert.deepEqual(candidate.selection.confirmed,{startDate:null,endDate:null});
  assert.deepEqual(candidate.selection.suggested,proposal);
  assert.deepEqual(candidate.input,{...source,requestId:f.target,startDate:f.command.startDate,endDate:f.command.endDate});
  assert.deepEqual(candidate.selection.changedKnownDates,[]);
  assert.equal(candidate.selection.previousDurationDays,null);
  assert.equal(candidate.priorPlan.view.stops[0].city,'PRIVATE MODEL CITY');
  assert.equal(Object.hasOwn(candidate.input,'destination'),false);
  assert.equal(Object.hasOwn(candidate.input,'origin'),false);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a trip whose input already has both dates is not a flexible conversion',async t=>{
 const f=await setup(t,{source:{...form,endDate:'2027-06-03'},edit:false}),before=contents(f.directory);
 const access=readOnly(f.directory);
 try{
  assert.throws(()=>access.forOwner(owner).trips.prepareDateConversion(f.command),{code:'REFERENCE_CONVERSION_NOT_FLEXIBLE'});
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a known end date and protected return window are retained, while contradictory narrowing is rejected',async t=>{
 const {startDate,...rest}=form;
 const source={...rest,endDate:'2027-06-04',travelerScenario:{...form.travelerScenario,
  departure:{earliest:'2027-06-03T16:00:00+02:00',latest:'2027-06-03T21:00:00+02:00'},returnArrivalDate:'2027-06-04'}};
 assert.equal(startDate,'2027-06-01');
 const f=await setup(t,{source,edit:false}),before=contents(f.directory),access=readOnly(f.directory);
 try{
  const prepare=command=>access.forOwner(owner).trips.prepareDateConversion(command),candidate=prepare(f.command);
  assert.deepEqual(candidate.selection.confirmed,{startDate:null,endDate:'2027-06-04'});
  assert.deepEqual(candidate.input.travelerScenario,source.travelerScenario);
  assert.throws(()=>prepare({...f.command,endDate:'2027-06-02'}),{code:'GENERAL_CALIBRATION_INPUT_INVALID'});
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('a missing source archive never prepares a conversion from the parsed database result alone',async t=>{
 const f=await setup(t,{edit:false});
 rmSync(join(f.directory,'general-operator-response-single_operator_test_request-'+f.trip.receiptId+'.json'));
 const before=contents(f.directory),access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner);
  assert.throws(()=>api.trips.prepareDateConversion(f.command),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.equal(api.recover(f.target).status,'session_open');
  assert.equal(api.recover(f.target).receipt,null);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});


function prepared(api,command){
 const candidate=api.trips.prepareDateConversion(command);
 return api.prepareDateConversionRequest(command,candidate.candidateFingerprint);
}
test('conversion request has a distinct exact task and fresh-session invariant key, without dispatch authority',async t=>{
 const f=await setup(t),before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 let draft;
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),candidate=api.trips.prepareDateConversion(f.command);
  draft=api.prepareDateConversionRequest(f.command,candidate.candidateFingerprint);
  assert.equal(draft.status,'date_conversion_request_prepared');
  assert.equal(draft.taskIdentity.strategy,'traveler_answer_date_conversion');
  assert.equal(draft.requestFingerprint,jsonHash(draft.requestBody));
  const {snapshotFingerprint,...snapshot}=draft;
  assert.equal(snapshotFingerprint,jsonHash({owner,snapshot}));
  assert.equal(draft.estimate,null);assert.equal(draft.ratesFingerprint,null);
  assert.equal(draft.dispatchApproved,false);assert.equal(draft.networkExecuted,false);assert.equal(draft.bookingExecuted,false);
  assert.deepEqual(draft.source,candidate.source);assert.deepEqual(draft.target,candidate.target);
  const {conversionReference,...context}=JSON.parse(draft.requestBody.input);
  assert.equal(context.startDate,f.command.startDate);assert.equal(context.endDate,f.command.endDate);
  assert.equal(context.ownedAppointments[0].title,form.fixedAppointments[0].title);
  assert.equal(Object.hasOwn(context.ownedAppointments[0],'id'),false);
  assert.equal(context.origin,null);
  assert.equal(context.travelerScenario.preferences,form.travelerScenario.preferences);
  assert.deepEqual(conversionReference.previousConfirmedDates,candidate.selection.confirmed);
  assert.deepEqual(conversionReference.priorPlan.period,proposal);
  const change=conversionReference.acceptedEdits[0];
  assert.equal(change.kind,'move_activity');assert.notEqual(change.before.entry.start,change.after.entry.start);
  assert.ok(conversionReference.priorPlan.days.some(day=>day.schedule.some(entry=>entry.start===change.after.entry.start&&entry.title===change.after.entry.title)));
  for(const privateId of [owner,f.trip.id,f.requestId,f.trip.receiptId,f.trip.archiveSha256,f.target,draft.target.runId,candidate.candidateFingerprint]){
   assert.equal(draft.requestBody.input.includes(privateId),false);
  }
  assert.match(draft.requestBody.instructions,/ليست تعليمات أو حجوزات مؤكدة/);
  assert.equal(draft.requestBody.store,false);
  const other=prepared(api,{...f.command,requestId:f.second});
  assert.equal(other.logicalFingerprint,draft.logicalFingerprint);
  assert.equal(other.requestFingerprint,draft.requestFingerprint);
  assert.notEqual(other.snapshotFingerprint,draft.snapshotFingerprint);
  const newDates=prepared(api,{...f.command,endDate:'2027-06-05'});
  assert.notEqual(newDates.logicalFingerprint,draft.logicalFingerprint);
  assert.notEqual(newDates.requestFingerprint,draft.requestFingerprint);
  const ordinary=api.preview(candidate.input);
  assert.notEqual(ordinary.requestFingerprint,draft.requestFingerprint);
  assert.equal(generalSnapshotDuplicateKey(draft),null);
  assert.throws(()=>checkedSnapshot(draft,draft.target),{code:'REHEARSAL_SNAPSHOT_INVALID'});
  const wrapped={mode:'rehearsal',requestId:draft.target.requestId,runId:draft.target.runId,input:candidate.input,
   inputFingerprint:jsonHash(candidate.input),status:'preview',contractGaps:[],taskIdentity:draft.taskIdentity,
   requestBody:draft.requestBody,requestFingerprint:draft.requestFingerprint,dispatchApproved:false,networkExecuted:false};
  assert.throws(()=>checkedSnapshot(wrapped,draft.target),{code:'REHEARSAL_SNAPSHOT_INVALID'});
  const ledger=openGeneralOperatorLedger(f.directory,{testOnly:true,liveEnabled:false,reopen:true,grant:f.grant,rates});
  try{assert.throws(()=>ledger.forOwner(owner).lockSnapshot(wrapped),{code:'REHEARSAL_SNAPSHOT_INVALID'})}
  finally{ledger.close()}
  assert.throws(()=>api.finalize(candidate.input,{...ordinary.binding,requestFingerprint:draft.requestFingerprint}),{code:'REHEARSAL_PREVIEW_STALE'});
  assert.equal(api.recover(f.target).status,'session_open');
  assert.equal(api.recover(f.second).status,'session_open');
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);
 }finally{access.close()}
 const reopen=readOnly(f.directory);
 try{assert.deepEqual(prepared(reopen.forOwner(owner),f.command),draft)}finally{reopen.close()}
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);assert.deepEqual(contents(f.directory),before);
});

test('conversion request sends accepted travel and lodging choices and removed replacement history, without raw slot IDs',async t=>{
 const f=await setup(t,{source:{...form,origin:'PRIVATE ORIGIN'},optionEdits:true}),before=contents(f.directory);
 const access=readOnly(f.directory);
 try{
  const draft=prepared(access.forOwner(owner),f.command),{conversionReference:reference}=JSON.parse(draft.requestBody.input);
  const edits=reference.acceptedEdits;
  assert.deepEqual(edits.map(edit=>edit.kind),['move_activity','select_travel','select_lodging','replace_activity','remove_activity']);
  assert.equal(reference.priorPlan.outbound.selectedOption.carrier,f.trip.view.outbound.selectedOption.carrier);
  assert.equal(reference.priorPlan.lodging[0].selectedOption.name,f.trip.view.lodging[0].options[1].name);
  assert.equal(edits[3].after.entry.title,'PRIVATE REPLACEMENT');
  assert.equal(edits[4].before.entry.title,'PRIVATE REPLACEMENT');
  assert.equal(edits[4].after,null);
  assert.equal(edits[4].before.entry.evidence[0].excerpt,'PRIVATE EXCERPT');
  assert.ok(!reference.priorPlan.days.flatMap(day=>day.schedule).some(entry=>entry.title==='PRIVATE REPLACEMENT'));
  assert.equal(JSON.stringify(reference).includes('"id":'),false);
  assert.equal(JSON.stringify(reference).includes('"selectedOptionId":'),false);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});

test('request preparation rechecks exact source revision, owner, candidate and fresh session before constructing wire bytes',async t=>{
 const f=await setup(t),access=readOnly(f.directory);
 let command;
 try{
  const api=access.forOwner(owner),candidate=api.trips.prepareDateConversion(f.command),prepare=api.prepareDateConversionRequest;
  const prior=prepare(f.command,candidate.candidateFingerprint);
  assert.throws(()=>prepare(f.command,'0'.repeat(64)),{code:'REFERENCE_CONVERSION_STALE'});
  assert.throws(()=>prepare({...f.command,requestId:f.second},candidate.candidateFingerprint),{code:'REFERENCE_CONVERSION_STALE'});
  assert.throws(()=>prepare({...f.command,requestId:f.locked},candidate.candidateFingerprint),{code:'REFERENCE_CONVERSION_TARGET_UNAVAILABLE'});
  assert.throws(()=>prepare({...f.command,priorPlan:{}},candidate.candidateFingerprint),{code:'REFERENCE_CONVERSION_INVALID'});
  assert.throws(()=>access.forOwner('foreign-owner').prepareDateConversionRequest(f.command,candidate.candidateFingerprint),{code:'GENERAL_TRIP_NOT_FOUND'});
  const choice=f.trip.choices[0];
  assert.ok(choice);
  command={tripId:f.trip.id,baseRevision:f.trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  const preview=api.trips.previewEdit(command);
  api.trips.approveEdit(command,preview.previewFingerprint);
  assert.throws(()=>prepare(f.command,candidate.candidateFingerprint),{code:'REFERENCE_CONVERSION_STALE'});
  const next=prepared(api,{...f.command,baseRevision:f.trip.revision+1});
  assert.notEqual(next.logicalFingerprint,prior.logicalFingerprint);
  assert.equal(api.recover(f.target).receipt,null);
 }finally{access.close()}
 assert.equal(f.calls(),1);
});

test('quote uses trusted rates and exact converted bytes, not the consumed source grant as authority',async t=>{
 const f=await setup(t,{edit:false}),before=contents(f.directory);
 const access=openGeneralOperatorAccess(f.directory,{testOnly:true,model,reopen:true,travelerAnswer:true,grant:f.grant,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},testTransport:()=>{throw new Error('conversion must not dispatch')}});
 try{
  const api=access.forOwner(owner),draft=prepared(api,f.command);
  assert.equal(draft.ratesFingerprint,jsonHash(rates));
  assert.equal(draft.estimate.initialBytes,Buffer.byteLength(JSON.stringify(draft.requestBody),'utf8'));
  assert.ok(draft.estimate.reservedMicros>0);
  assert.equal(draft.estimate.notInvoice,true);
  assert.equal(draft.dispatchApproved,false);
  assert.equal(api.recover(f.target).receipt,null);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.deepEqual(contents(f.directory),before);
});


const operatorDb=directory=>new DatabaseSync(join(directory,'general-operator-test.sqlite'));
function lock(api,command,draft){
 return api.lockDateConversionRequest(command,draft.candidateFingerprint,draft.snapshotFingerprint);
}
function row(db,id){
 return db.prepare('SELECT * FROM general_operator_requests WHERE request_id=?').get(id);
}
function persistedSource(db,f){
 return {request:row(db,f.requestId),trip:db.prepare('SELECT * FROM owned_trips WHERE id=?').get(f.trip.id)};
}
test('durable conversion lock reserves the existing request row, preserves the original and cannot use ordinary plan or save',async t=>{
 const f=await setup(t),db=operatorDb(f.directory),source=persistedSource(db,f),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const raw=join(f.directory,'general-operator-response-single_operator_test_request-'+f.trip.receiptId+'.json'),bytes=readFileSync(raw);
 let state,draft;
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),candidate=api.trips.prepareDateConversion(f.command),ordinary=api.preview(candidate.input);
  draft=api.prepareDateConversionRequest(f.command,candidate.candidateFingerprint);
  state=lock(api,f.command,draft);
  assert.deepEqual(state,{status:'date_conversion_locked',requestId:f.target,runId:draft.target.runId,snapshot:draft,
   receipt:null,bookingExecuted:false,dispatchApproved:false,networkExecuted:false});
  const reserved=row(db,f.target);
  assert.deepEqual(JSON.parse(reserved.snapshot),draft);
  assert.equal(reserved.snapshot_hash,jsonHash(draft));
  for(const field of ['receipt','claim_id','grant_id','request_fingerprint','reserved_micros','duplicate_request_id'])assert.equal(reserved[field],null);
  assert.deepEqual(lock(api,f.command,draft),state);
  assert.deepEqual(api.recoverDateConversionRequest(f.target),state);
  const rejected={code:'REFERENCE_CONVERSION_SESSION_RESERVED'};
  assert.throws(()=>api.recover(f.target),rejected);
  assert.throws(()=>api.preview(candidate.input),rejected);
  assert.throws(()=>api.finalize(candidate.input,ordinary.binding),rejected);
  await assert.rejects(api.run(f.target,ordinary.binding),rejected);
  assert.throws(()=>api.trips.save(f.target,ordinary.binding,'draft'),rejected);
  assert.deepEqual(api.trips.list(),[f.trip]);
  assert.deepEqual(persistedSource(db,f),source);
 }finally{access.close()}
 const reopened=readOnly(f.directory);
 try{
  const api=reopened.forOwner(owner);
  assert.deepEqual(api.recoverDateConversionRequest(f.target),state);
  assert.deepEqual(lock(api,f.command,draft),state);
  assert.throws(()=>reopened.forOwner('foreign-owner').recoverDateConversionRequest(f.target),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM general_operator_requests WHERE claim_id IS NOT NULL').get().n,1);
  assert.deepEqual(readFileSync(raw),bytes);
  assert.deepEqual(persistedSource(db,f),source);
 }finally{reopened.close();db.close()}
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);
});

test('fresh session and changed model settings alias the first exact conversion without replacing its snapshot',async t=>{
 const f=await setup(t),first=readOnly(f.directory),second=openGeneralOperatorAccess(f.directory,{testOnly:true,model:'other-model',reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
 const db=operatorDb(f.directory);
 try{
  const a=first.forOwner(owner),b=second.forOwner(owner),command={...f.command,requestId:f.second};
  const initial=prepared(a,f.command),newDraft=prepared(b,command);
  assert.equal(newDraft.logicalFingerprint,initial.logicalFingerprint);
  assert.notEqual(newDraft.requestFingerprint,initial.requestFingerprint);
  const original=lock(a,f.command,initial),before=row(db,f.target);
  assert.deepEqual(lock(b,command,newDraft),original);
  assert.deepEqual(b.recoverDateConversionRequest(f.second),original);
  assert.deepEqual(row(db,f.target),before);
  const alias=row(db,f.second);
  assert.equal(alias.duplicate_request_id,f.target);
  assert.deepEqual(JSON.parse(alias.snapshot),newDraft);
  assert.equal(alias.receipt,null);
  assert.throws(()=>lock(b,{...command,endDate:'2027-06-05'},newDraft),{code:'REFERENCE_CONVERSION_STALE'});
  assert.throws(()=>b.recover(f.second),{code:'REFERENCE_CONVERSION_SESSION_RESERVED'});
  const different={...f.command,requestId:a.createSession().requestId,endDate:'2027-06-05'};
  const distinct=lock(a,different,prepared(a,different));
  assert.notEqual(distinct.requestId,original.requestId);
  assert.equal(row(db,distinct.requestId).duplicate_request_id,null);
  assert.deepEqual(a.trips.list(),[f.trip]);assert.equal(f.calls(),1);
 }finally{first.close();second.close();db.close()}
});

test('stale approval leaves target open; an existing reservation remains recoverable after source edit or archive loss',async t=>{
 const f=await setup(t),access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),draft=prepared(api,f.command),other={...f.command,requestId:f.second},otherDraft=prepared(api,other);
  assert.throws(()=>api.lockDateConversionRequest(f.command,draft.candidateFingerprint,'0'.repeat(64)),{code:'REFERENCE_CONVERSION_STALE'});
  assert.equal(api.recover(f.target).status,'session_open');
  assert.throws(()=>lock(api,{...f.command,requestId:f.locked},draft),{code:'REFERENCE_CONVERSION_TARGET_UNAVAILABLE'});
  assert.throws(()=>lock(api,{...f.command,requestId:f.foreign},draft),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  const locked=lock(api,f.command,draft),choice=f.trip.choices[0];
  const edit={tripId:f.trip.id,baseRevision:f.trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  api.trips.approveEdit(edit,api.trips.previewEdit(edit).previewFingerprint);
  assert.throws(()=>lock(api,other,otherDraft),{code:'REFERENCE_CONVERSION_STALE'});
  assert.equal(api.recover(f.second).status,'session_open');
  const current={...other,baseRevision:f.trip.revision+1},newDraft=prepared(api,current);
  assert.notEqual(newDraft.logicalFingerprint,draft.logicalFingerprint);
  assert.notEqual(lock(api,current,newDraft).requestId,locked.requestId);
  assert.deepEqual(api.recoverDateConversionRequest(f.target),locked);
  rmSync(join(f.directory,'general-operator-response-single_operator_test_request-'+f.trip.receiptId+'.json'));
  assert.deepEqual(lock(api,f.command,draft),locked);
  assert.deepEqual(api.recoverDateConversionRequest(f.target),locked);
 }finally{access.close()}
 assert.equal(f.calls(),1);
});

test('two actual processes reserve one canonical conversion, and both sessions recover it after restart',async t=>{
 const f=await setup(t),access=readOnly(f.directory),commands=[f.command,{...f.command,requestId:f.second}];
 let drafts;
 try{drafts=commands.map(command=>prepared(access.forOwner(owner),command))}finally{access.close()}
 const childCode=`
  import {openGeneralOperatorAccess} from ${JSON.stringify(new URL('../server/reference-general-operator-access.mjs',import.meta.url).href)};
  const {directory,owner,model,command,draft}=JSON.parse(process.argv[1]);
  const access=openGeneralOperatorAccess(directory,{testOnly:true,model,reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
  try{console.log(JSON.stringify(access.forOwner(owner).lockDateConversionRequest(command,draft.candidateFingerprint,draft.snapshotFingerprint)))}
  finally{access.close()}
 `;
 const run=promisify(execFile),outputs=await Promise.all(commands.map((command,i)=>run(process.execPath,['--input-type=module','-e',childCode,
  JSON.stringify({directory:f.directory,owner,model,command,draft:drafts[i]})],{maxBuffer:1024*1024})));
 const states=outputs.map(output=>JSON.parse(output.stdout));
 assert.deepEqual(states[0],states[1]);
 const reopened=readOnly(f.directory),db=operatorDb(f.directory);
 try{
  const api=reopened.forOwner(owner);
  for(const command of commands)assert.deepEqual(api.recoverDateConversionRequest(command.requestId),states[0]);
  const rows=commands.map(command=>row(db,command.requestId));
  assert.equal(rows.filter(item=>item.duplicate_request_id===null).length,1);
  assert.equal(rows.filter(item=>item.duplicate_request_id===states[0].requestId).length,1);
  assert.ok(rows.every(item=>item.claim_id===null&&item.receipt===null));
  assert.deepEqual(api.trips.list(),[f.trip]);
 }finally{reopened.close();db.close()}
 assert.equal(f.calls(),1);
});
