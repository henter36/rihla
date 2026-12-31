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
import {conversionOperationFingerprint} from '../server/reference-general-date-conversion-execution.mjs';
import {generalOperatorGrant} from '../server/reference-general-operator-budget.mjs';
import {readGeneralOperatorStore} from '../scripts/research-general-operator-readback.mjs';
import {replayNativeTravelerArchive,replayAllNativeTravelerArchives,withNativeTravelerArchiveCopy} from '../scripts/research-general-traveler-answer-replay.mjs';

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


function conversionGrant(f,draft,overrides={}){
 return {...f.grant,grantId:randomUUID(),taskFingerprint:draft.taskIdentity.fingerprint,
  conversionLogicalFingerprint:draft.logicalFingerprint,requestFingerprints:[draft.requestFingerprint],...overrides};
}
function testAccess(f,grant,testTransport){
 return openGeneralOperatorAccess(f.directory,{testOnly:true,model,reopen:true,travelerAnswer:true,grant,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},testTransport});
}
function lockPair(f){
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),command={...f.command,requestId:f.second};
  const draft=prepared(api,f.command),alias=prepared(api,command);
  const state=lock(api,f.command,draft);
  assert.deepEqual(lock(api,command,alias),state);
  return draft;
 }finally{access.close()}
}
function archiveFile(f,receipt){
 return join(f.directory,'general-operator-response-single_operator_test_request-'+receipt.receiptId+'.json');
}

test('synthetic conversion has independent exact authority, one receipt, original bytes and a read-only comparison',async t=>{
 const f=await setup(t),draft=lockPair(f),db=operatorDb(f.directory),source=persistedSource(db,f);
 const network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 let calls=0,bytes,state;
 const rejected=testAccess(f,f.grant,()=>{throw new Error('ordinary grant must not dispatch conversion')});
 try{await assert.rejects(rejected.forOwner(owner).runDateConversion(f.target,draft.snapshotFingerprint),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'})}
 finally{rejected.close()}
 const wrong=testAccess(f,conversionGrant(f,draft,{conversionLogicalFingerprint:'0'.repeat(64)}),()=>{throw new Error('wrong source grant')});
 try{await assert.rejects(wrong.forOwner(owner).runDateConversion(f.target,draft.snapshotFingerprint),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'})}
 finally{wrong.close()}
 assert.equal(row(db,f.target).receipt,null);
 const grant=conversionGrant(f,draft);
 const access=testAccess(f,grant,async(body,callbacks)=>{
  calls++;
  assert.deepEqual(body,draft.requestBody);
  const reserved=row(db,f.target);
  assert.equal(reserved.request_fingerprint,conversionOperationFingerprint(draft));
  assert.equal(reserved.result,null);assert.equal(reserved.diagnostic,null);
  assert.equal(callbacks.receipt.binding.requestFingerprint,draft.requestFingerprint);
  assert.equal(callbacks.receipt.binding.logicalFingerprint,draft.logicalFingerprint);
  assert.equal(callbacks.receipt.binding.operationFingerprint,reserved.request_fingerprint);
  const raw=syntheticTravelerAnswer(body);bytes=Buffer.from(JSON.stringify(raw,null,2));
  callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});
  assert.equal(row(db,f.target).result,null);
  assert.deepEqual(Buffer.from(JSON.parse(readFileSync(archiveFile(f,callbacks.receipt),'utf8')).bodyBase64,'base64'),bytes);
  return raw;
 });
 try{
  const api=access.forOwner(owner);
  await assert.rejects(api.runDateConversion(f.second,'0'.repeat(64)),{code:'REFERENCE_CONVERSION_STALE'});
  state=await api.runDateConversion(f.second,draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_completed');
  assert.equal(state.requestId,f.target);assert.equal(state.receipt.grantId,grant.grantId);
  assert.equal(state.receipt.conversion.input.endDate,f.command.endDate);
  assert.equal(state.receipt.conversion.context.ownedAppointments[0].title,form.fixedAppointments[0].title);
  assert.ok(state.receipt.conversion.context.ownedAppointments[0].id);
  assert.equal(state.dispatchApproved,false);assert.equal(state.networkExecuted,false);
  assert.ok(state.diagnostic.reportedUsage.estimatedUsd>0);
  assert.equal(state.diagnostic.billingReviewRequired,false);
  const result=api.dateConversionResult(f.target);
  assert.equal(result.status,'date_conversion_projected');
  assert.deepEqual(result.previous.period,proposal);
  assert.equal(result.proposed.period.endDate,f.command.endDate);
  assert.equal(result.proposed.days.length,4);assert.equal(result.canApprove,false);
  assert.equal(result.review.conflicts.length,0);
  assert.deepEqual(api.dateConversionResult(f.second),result);
  const ordinary={requestId:api.createSession().requestId,destination:'UNRELATED',startDate:'2027-06-01',endDate:'2027-06-03'};
  const preview=api.preview(ordinary);api.finalize(ordinary,preview.binding);
  await assert.rejects(api.run(ordinary.requestId,preview.binding),{code:'GENERAL_OPERATOR_APPROVAL_REQUIRED'});
  assert.deepEqual(api.trips.list(),[f.trip]);
  assert.deepEqual(persistedSource(db,f),source);
 }finally{access.close()}
 const reopened=readOnly(f.directory);
 try{
  const api=reopened.forOwner(owner);
  assert.deepEqual(await api.runDateConversion(f.target,draft.snapshotFingerprint),state);
  assert.deepEqual(await api.runDateConversion(f.second,draft.snapshotFingerprint),state);
  assert.equal(api.dateConversionResult(f.second).status,'date_conversion_projected');
  assert.equal(row(db,f.second).receipt,null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM general_operator_requests WHERE claim_id IS NOT NULL').get().n,2);
  assert.deepEqual(Buffer.from(JSON.parse(readFileSync(archiveFile(f,state.receipt),'utf8')).bodyBase64,'base64'),bytes);
  const report=readGeneralOperatorStore(f.directory,owner,{testOnly:true,requestIds:[f.target]});
  assert.equal(report.claims[0].status,'date_conversion_completed');
  assert.equal(report.claims[0].review.task,'traveler_answer_date_conversion');
 }finally{reopened.close();db.close()}
 assert.equal(calls,1);assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);
});

test('archive written before a lost response recovers the conversion without a second dispatch or assumed usage',async t=>{
 const f=await setup(t),draft=lockPair(f),grant=conversionGrant(f,draft);
 let calls=0,bytes,state;
 const access=testAccess(f,grant,async(body,callbacks)=>{
  calls++;
  bytes=Buffer.from(JSON.stringify(syntheticTravelerAnswer(body),null,2));
  callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});
  throw new Error('simulated lost transport response after archive');
 });
 try{
  const api=access.forOwner(owner);
  state=await api.runDateConversion(f.target,draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_completed');
  assert.equal(state.diagnostic.outcome,'archive_recovered');
  assert.equal(state.diagnostic.billingReviewRequired,true);
  assert.equal(state.diagnostic.reportedUsage,undefined);
  assert.equal(api.dateConversionResult(f.second).status,'date_conversion_projected');
 }finally{access.close()}
 const db=operatorDb(f.directory),reopened=readOnly(f.directory);
 try{
  assert.equal(row(db,f.target).result,null);
  const api=reopened.forOwner(owner);
  assert.deepEqual(await api.runDateConversion(f.second,draft.snapshotFingerprint),state);
  assert.deepEqual(Buffer.from(JSON.parse(readFileSync(archiveFile(f,state.receipt),'utf8')).bodyBase64,'base64'),bytes);
  assert.deepEqual(api.trips.list(),[f.trip]);
 }finally{db.close();reopened.close()}
 assert.equal(calls,1);
});

test('missing exact response bytes remain an unknown claimed outcome, and new authority cannot retry',async t=>{
 const f=await setup(t),draft=lockPair(f);
 let calls=0,state;
 const access=testAccess(f,conversionGrant(f,draft),async body=>{
  calls++;
  return syntheticTravelerAnswer(body); // no raw callback: never manufacture an archive
 });
 try{
  state=await access.forOwner(owner).runDateConversion(f.target,draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_unknown_outcome');
  assert.equal(state.diagnostic.errorCode,'GENERAL_OPERATOR_ARCHIVE_INVALID');
  assert.equal(state.diagnostic.billingReviewRequired,true);
  assert.equal(state.diagnostic.reportedUsage,undefined);
  assert.equal(access.forOwner(owner).dateConversionResult(f.target).status,'archive_missing');
 }finally{access.close()}
 const reopened=testAccess(f,conversionGrant(f,draft),()=>{calls++;throw new Error('duplicate')});
 try{assert.deepEqual(await reopened.forOwner(owner).runDateConversion(f.second,draft.snapshotFingerprint),state)}
 finally{reopened.close()}
 assert.equal(calls,1);
});

test('source revision is rechecked before claiming; no receipt on stale conversion',async t=>{
 const f=await setup(t),draft=lockPair(f),access=testAccess(f,conversionGrant(f,draft),()=>{throw new Error('stale source must not dispatch')});
 try{
  const api=access.forOwner(owner),choice=f.trip.choices[0],edit={tripId:f.trip.id,baseRevision:f.trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  api.trips.approveEdit(edit,api.trips.previewEdit(edit).previewFingerprint);
  await assert.rejects(api.runDateConversion(f.target,draft.snapshotFingerprint),{code:'REFERENCE_CONVERSION_STALE'});
  const state=api.recoverDateConversionRequest(f.target);
  assert.equal(state.status,'date_conversion_locked');assert.equal(state.receipt,null);
 }finally{access.close()}
});

test('malformed archived result stays original-only, ordinary planning still works after a conversion claim',async t=>{
 const f=await setup(t),draft=lockPair(f);
 let state,calls=0;
 const access=testAccess(f,conversionGrant(f,draft),async(body,callbacks)=>{
  calls++;
  const raw=syntheticTravelerAnswer(body);raw.output[0].content[0].text='not JSON';
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
  return raw;
 });
 try{
  const api=access.forOwner(owner);
  state=await api.runDateConversion(f.target,draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_completed');
  const result=api.dateConversionResult(f.target);
  assert.equal(result.status,'original_only');assert.equal(result.reason,'TRAVELER_ANSWER_INVALID');
  assert.equal(result.canApprove,false);
 }finally{access.close()}
 const ordinary=testAccess(f,{...f.grant,grantId:randomUUID()},async(body,callbacks)=>{
  const raw=syntheticTravelerAnswer(body);
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw)),{httpStatus:200,providerRequestId:null});
  return raw;
 });
 try{
  const api=ordinary.forOwner(owner),input={requestId:api.createSession().requestId,destination:'NEW ORDINARY',startDate:'2027-07-01',endDate:'2027-07-02'};
  const preview=api.preview(input);api.finalize(input,preview.binding);
  assert.equal((await api.run(input.requestId,preview.binding)).status,'completed');
  assert.deepEqual(await api.runDateConversion(f.second,draft.snapshotFingerprint),state);
 }finally{ordinary.close()}
 assert.equal(calls,1);
});


test('simultaneous synthetic runs share one claim; conversion grants cannot authorize live mode',async t=>{
 const f=await setup(t),draft=lockPair(f),grant=conversionGrant(f,draft);
 assert.throws(()=>generalOperatorGrant({...grant,scope:'operator_live'},{testOnly:false,model,rates,directory:f.directory}),
  {code:'GENERAL_OPERATOR_APPROVAL_INVALID'});
 let calls=0,signal,release;
 const entered=new Promise(resolve=>{signal=resolve}),finish=new Promise(resolve=>{release=resolve});
 const first=testAccess(f,grant,async(body,callbacks)=>{
  calls++;signal();await finish;
  const raw=syntheticTravelerAnswer(body);
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
  return raw;
 });
 const second=testAccess(f,grant,()=>{calls++;throw new Error('duplicate transport')});
 try{
  const a=first.forOwner(owner),b=second.forOwner(owner),running=a.runDateConversion(f.target,draft.snapshotFingerprint);
  await entered;
  try{
   const pending=await b.runDateConversion(f.second,draft.snapshotFingerprint);
   assert.equal(pending.status,'date_conversion_unknown_outcome');
   assert.equal(calls,1);
  }finally{release()}
  const completed=await running;
  assert.equal(completed.status,'date_conversion_completed');
  assert.deepEqual(await b.runDateConversion(f.second,draft.snapshotFingerprint),completed);
 }finally{first.close();second.close()}
 assert.equal(calls,1);
});

test('a converted answer contradicting a fixed appointment is preserved and visibly conflicted, not approved',async t=>{
 const f=await setup(t),draft=lockPair(f);
 const access=testAccess(f,conversionGrant(f,draft),async(body,callbacks)=>{
  const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0],answer=JSON.parse(part.text);
  const appointment=answer.days.flatMap(day=>day.schedule).find(item=>item.title===form.fixedAppointments[0].title);
  appointment.start='11:00';appointment.end='12:00';part.text=JSON.stringify(answer);
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
  return raw;
 });
 try{
  const api=access.forOwner(owner),state=await api.runDateConversion(f.target,draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_completed');
  const result=api.dateConversionResult(f.target);
  assert.equal(result.status,'date_conversion_projected');
  assert.ok(result.review.conflicts.some(item=>item.code.startsWith('APPOINTMENT_')));
  assert.equal(result.canApprove,false);
  const command=approvalCommand(f),preview=api.trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,false);
  assert.throws(()=>api.trips.approveDateConversion(command,preview.previewFingerprint),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(api.trips.list(),[f.trip]);
 }finally{access.close()}
});

async function completedConversion(f,{alter,loseResponse=false}={}){
 const draft=lockPair(f);
 let calls=0;
 const access=testAccess(f,conversionGrant(f,draft),async(body,callbacks)=>{
  calls++;
  const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0];
  if(alter){const answer=JSON.parse(part.text);alter(answer);part.text=JSON.stringify(answer)}
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
  if(loseResponse)throw new Error('lost after archive');
  return raw;
 });
 try{
  const state=await access.forOwner(owner).runDateConversion(f.target,draft.snapshotFingerprint);
  assert.equal(calls,1);
  return state;
 }finally{access.close()}
}
const approvalCommand=(f,id=f.target)=>({tripId:f.trip.id,baseRevision:f.trip.revision,requestId:id});

test('dated approval atomically replaces the same owned draft, retains both archives and reopens original save and edit receipts',async t=>{
 const f=await setup(t),state=await completedConversion(f,{loseResponse:true});
 const network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const db=operatorDb(f.directory),source=persistedSource(db,f),oldRecord=JSON.parse(source.trip.body);
 const oldFile=archiveFile(f,{receiptId:f.trip.receiptId}),newFile=archiveFile(f,state.receipt);
 const oldBytes=readFileSync(oldFile),newBytes=readFileSync(newFile);
 const command=approvalCommand(f),alias=approvalCommand(f,f.second);
 const access=readOnly(f.directory);let receipt,after,newEdit,newEditReceipt;
 try{
  const api=access.forOwner(owner),trips=api.trips,preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.status,'date_conversion_approval_preview');assert.equal(preview.canApprove,true);
  assert.equal(preview.proposed.period.endDate,f.command.endDate);
  assert.deepEqual(trips.previewDateConversionApproval(alias),preview);
  assert.deepEqual(persistedSource(db,f),source);
  assert.throws(()=>trips.approveDateConversion(command,'0'.repeat(64)),{code:'REFERENCE_CONVERSION_STALE'});
  receipt=trips.approveDateConversion(alias,preview.previewFingerprint);
  assert.equal(receipt.status,'date_conversion_saved');assert.deepEqual(receipt.trip,{id:f.trip.id,revision:f.trip.revision+1});
  assert.equal(receipt.requestId,f.target);assert.equal(receipt.bookingExecuted,false);
  after=trips.get(f.trip.id);
  assert.equal(after.readiness,'draft');assert.equal(after.canApprove,false);
  assert.equal(after.startDate,f.command.startDate);assert.equal(after.endDate,f.command.endDate);
  assert.equal(after.receiptId,state.receipt.receiptId);assert.deepEqual(after.view,preview.proposed);
  assert.deepEqual(trips.list(),[after]);assert.deepEqual(trips.listForRequest(f.requestId),[after]);
  assert.deepEqual(trips.save(f.requestId,api.recover(f.requestId).binding,'draft').trip,receipt.trip);
  const stored=JSON.parse(persistedSource(db,f).trip.body);
  assert.equal(stored.schemaVersion,7);assert.deepEqual(stored.conversion.source,oldRecord);assert.equal(stored.trip.edits.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
  assert.deepEqual(trips.approveDateConversion(command,preview.previewFingerprint),receipt);
  assert.deepEqual(trips.previewDateConversionApproval(alias),receipt);
  const oldEdit=oldRecord.trip.edits[0],oldCommand={tripId:f.trip.id,baseRevision:oldEdit.baseRevision,activityId:oldEdit.activityId,proposedStart:oldEdit.proposedStart};
  assert.equal(trips.approveEdit(oldCommand,oldEdit.previewFingerprint).trip.revision,f.trip.revision);
  const choice=after.choices[0];assert.ok(choice);
  newEdit={tripId:f.trip.id,baseRevision:after.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  const editPreview=trips.previewEdit(newEdit);newEditReceipt=trips.approveEdit(newEdit,editPreview.previewFingerprint);
  assert.equal(newEditReceipt.trip.revision,after.revision+1);newEdit.previewFingerprint=editPreview.previewFingerprint;
  assert.deepEqual(trips.approveDateConversion(alias,preview.previewFingerprint),receipt);
  assert.throws(()=>trips.prepareDateConversion({...f.command,requestId:api.createSession().requestId,baseRevision:after.revision+1}),{code:'REFERENCE_CONVERSION_NOT_FLEXIBLE'});
 }finally{access.close()}
 const reopened=readOnly(f.directory);
 try{
  const api=reopened.forOwner(owner),trips=api.trips,current=trips.get(f.trip.id);
  assert.equal(current.revision,newEditReceipt.trip.revision);assert.equal(current.id,f.trip.id);
  assert.deepEqual(trips.approveDateConversion(command,receipt.previewFingerprint),receipt);
  const {previewFingerprint,...edit}=newEdit;assert.deepEqual(trips.approveEdit(edit,previewFingerprint),newEditReceipt);
  assert.deepEqual(trips.save(f.requestId,api.recover(f.requestId).binding,'draft').trip,{id:f.trip.id,revision:current.revision});
  assert.deepEqual(persistedSource(db,f).request,source.request);
  assert.deepEqual(readFileSync(oldFile),oldBytes);assert.deepEqual(readFileSync(newFile),newBytes);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM general_operator_requests WHERE claim_id IS NOT NULL').get().n,2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM owned_trips').get().n,1);
 }finally{reopened.close();db.close()}
 assert.equal(network.mock.callCount(),0);
});

test('native archive batch reopens and edits the approved conversion from its original source receipt',async t=>{
 const f=await setup(t),state=await completedConversion(f),access=readOnly(f.directory);
 let current;
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f);
  trips.approveDateConversion(command,trips.previewDateConversionApproval(command).previewFingerprint);
  const trip=trips.get(f.trip.id),choice=trip.choices[0];
  const edit={tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  trips.approveEdit(edit,trips.previewEdit(edit).previewFingerprint);
  current=trips.get(trip.id);
 }finally{access.close()}
 const before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const sourceReplay=()=>replayNativeTravelerArchive(f.directory,owner,f.requestId,f.trip.archiveSha256,{testOnly:true});
 const proof=await sourceReplay();
 assert.equal(proof.savedPreviously,true);
 assert.equal(proof.convertedFromSavedDraft,true);
 assert.equal(proof.initialRevision,current.revision);
 assert.equal(proof.finalRevision,current.revision+proof.exactReplays);
 assert.equal(proof.days,4);
 assert.equal(proof.appointments.rejected,1);
 assert.equal(proof.reopened,true);
 assert.equal(proof.archiveUnchanged,true);
 assert.equal(proof.claimLedgerUnchanged,true);
 assert.equal(proof.sourceUnchanged,true);
 const batch=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true});
 assert.deepEqual(batch.counts,{total:2,passed:1,skipped:1,failed:0});
 assert.equal(batch.results.find(row=>row.status==='skipped').reason,'unsupported_contract');
 assert.equal(batch.results.find(row=>row.status==='passed').proof.convertedFromSavedDraft,true);
 assert.doesNotMatch(JSON.stringify(batch),/PRIVATE|conversion-owner|[a-f0-9]{64}/);
 await withNativeTravelerArchiveCopy(f.directory,owner,f.requestId,f.trip.archiveSha256,settings=>{
  const api=settings.access.forOwner(owner);
  assert.deepEqual(api.trips.list(),[current]);
  assert.deepEqual(api.trips.get(current.id),current);
  assert.throws(()=>api.recover(state.requestId),{code:'GENERAL_NATIVE_REPLAY_INVALID'});
  assert.throws(()=>api.result(state.requestId),{code:'GENERAL_NATIVE_REPLAY_INVALID'});
  assert.throws(()=>settings.access.forOwner('foreign-owner'),{code:'GENERAL_NATIVE_REPLAY_INVALID'});
  settings.reopen();
  assert.deepEqual(settings.access.forOwner(owner).trips.get(current.id),current);
 },{testOnly:true});
 assert.deepEqual(contents(f.directory),before);
 assert.equal(network.mock.callCount(),0);
 const path=archiveFile(f,state.receipt);
 rmSync(path);
 const withoutArchive=contents(f.directory);
 await assert.rejects(sourceReplay);
 assert.deepEqual(contents(f.directory),withoutArchive);
 assert.equal(network.mock.callCount(),0);
});

test('date approval loses a race to an accepted source edit, cannot use another owner or session, and does not overwrite the source',async t=>{
 const f=await setup(t);await completedConversion(f);
 const first=readOnly(f.directory),second=readOnly(f.directory);
 try{
  const a=first.forOwner(owner).trips,b=second.forOwner(owner).trips,command=approvalCommand(f);
  const preview=a.previewDateConversionApproval(command);assert.equal(preview.canApprove,true);
  assert.throws(()=>second.forOwner('foreign-owner').trips.previewDateConversionApproval(command),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.throws(()=>b.previewDateConversionApproval(approvalCommand(f,f.locked)),{code:'REFERENCE_CONVERSION_NOT_LOCKED'});
  const choice=f.trip.choices[0],edit={tripId:f.trip.id,baseRevision:f.trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  b.approveEdit(edit,b.previewEdit(edit).previewFingerprint);
  const changed=b.get(f.trip.id);
  assert.throws(()=>a.approveDateConversion(command,preview.previewFingerprint),{code:'REFERENCE_CONVERSION_STALE'});
  assert.deepEqual(a.get(f.trip.id),changed);assert.deepEqual(a.list(),[changed]);
 }finally{first.close();second.close()}
});

test('two actual processes approve one conversion and recover the same receipt after restart',async t=>{
 const f=await setup(t);await completedConversion(f);
 const commands=[approvalCommand(f),approvalCommand(f,f.second)],access=readOnly(f.directory);
 let preview;
 try{
  const trips=access.forOwner(owner).trips;preview=trips.previewDateConversionApproval(commands[0]);
  assert.deepEqual(trips.previewDateConversionApproval(commands[1]),preview);
 }finally{access.close()}
 const code=`
  import {openGeneralOperatorAccess} from ${JSON.stringify(new URL('../server/reference-general-operator-access.mjs',import.meta.url).href)};
  const {directory,owner,model,command,fingerprint}=JSON.parse(process.argv[1]);
  const access=openGeneralOperatorAccess(directory,{testOnly:true,model,reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
  try{console.log(JSON.stringify(access.forOwner(owner).trips.approveDateConversion(command,fingerprint)))}finally{access.close()}
 `;
 const run=promisify(execFile),outputs=await Promise.all(commands.map(command=>run(process.execPath,['--input-type=module','-e',code,
  JSON.stringify({directory:f.directory,owner,model,command,fingerprint:preview.previewFingerprint})])));
 const saved=outputs.map(output=>JSON.parse(output.stdout));assert.deepEqual(saved[0],saved[1]);
 const reopened=readOnly(f.directory);
 try{
  const trips=reopened.forOwner(owner).trips;
  assert.deepEqual(trips.approveDateConversion(commands[1],preview.previewFingerprint),saved[0]);
  assert.equal(trips.list().length,1);assert.equal(trips.get(f.trip.id).revision,f.trip.revision+1);
 }finally{reopened.close()}
});

test('a missing protected appointment blocks replacement but unresolved lodging and transport do not',async t=>{
 const f=await setup(t);
 await completedConversion(f,{alter(answer){
  for(const day of answer.days)day.schedule=day.schedule.filter(item=>item.title!==form.fixedAppointments[0].title);
 }});
 const access=readOnly(f.directory);
 try{
  const api=access.forOwner(owner),command=approvalCommand(f),preview=api.trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,false);assert.ok(preview.blockers.some(item=>item.code==='APPOINTMENT_UNRESOLVED'));
  assert.throws(()=>api.trips.approveDateConversion(command,preview.previewFingerprint),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(api.trips.list(),[f.trip]);
 }finally{access.close()}
 const g=await setup(t);
 await completedConversion(g,{alter(answer){answer.lodging=[];answer.outbound=null;answer.return=null;for(const day of answer.days)day.overnightCity=null}});
 const other=readOnly(g.directory);
 try{
  const trips=other.forOwner(owner).trips,command=approvalCommand(g),preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,true);assert.equal(preview.proposed.outbound,null);assert.deepEqual(preview.proposed.lodging,[]);
  const saved=trips.approveDateConversion(command,preview.previewFingerprint);assert.equal(saved.trip.id,g.trip.id);
  assert.equal(trips.get(g.trip.id).view.outbound,null);
 }finally{other.close()}
});

test('conversion approval cannot substitute a parsed database result for the missing original archive',async t=>{
 const f=await setup(t),state=await completedConversion(f);
 const access=readOnly(f.directory);
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f),preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,true);
  rmSync(archiveFile(f,state.receipt));
  assert.equal(trips.previewDateConversionApproval(command).status,'archive_missing');
  assert.throws(()=>trips.approveDateConversion(command,preview.previewFingerprint),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(trips.list(),[f.trip]);
 }finally{access.close()}
});


test('a dated response with activities outside the chosen period remains a comparison, never a replacement',async t=>{
 const f=await setup(t);
 await completedConversion(f,{alter(answer){answer.days.at(-1).date='2027-06-05'}});
 const access=readOnly(f.directory);
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f),preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,false);assert.ok(preview.blockers.some(item=>item.code==='CONVERSION_DAY_OUTSIDE_CHOSEN_DATES'));
  assert.throws(()=>trips.approveDateConversion(command,preview.previewFingerprint),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(trips.list(),[f.trip]);
 }finally{access.close()}
});

test('converted records cannot be rebound to another archive or have their approval fingerprint replaced',async t=>{
 const f=await setup(t);await completedConversion(f);
 const access=readOnly(f.directory),db=operatorDb(f.directory);
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f),preview=trips.previewDateConversionApproval(command);
  trips.approveDateConversion(command,preview.previewFingerprint);
  const saved=JSON.parse(persistedSource(db,f).trip.body);
  const update=db.prepare('UPDATE owned_trips SET body=? WHERE id=?');
  const wrong=structuredClone(saved);wrong.conversion.comparisonFingerprint='0'.repeat(64);
  update.run(JSON.stringify(wrong),f.trip.id);
  assert.throws(()=>trips.get(f.trip.id),{code:'REFERENCE_CONVERSION_STALE'});
  const changed=structuredClone(saved);changed.trip.archiveSha256='0'.repeat(64);
  update.run(JSON.stringify(changed),f.trip.id);
  assert.throws(()=>trips.get(f.trip.id),{code:'GENERAL_TRIP_CONFLICT'});
  update.run(JSON.stringify(saved),f.trip.id);
  assert.equal(trips.get(f.trip.id).id,f.trip.id);
 }finally{access.close();db.close()}
});

test('the explicitly declared date-line edge remains admissible in a converted draft',async t=>{
 const source={...form,travelerScenario:{...form.travelerScenario,dateLineCrossing:true}};
 const f=await setup(t,{source});
 await completedConversion(f,{alter(answer){answer.days.at(-1).date='2027-06-05'}});
 const access=readOnly(f.directory);
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f),preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,true);
  const saved=trips.approveDateConversion(command,preview.previewFingerprint);
  assert.equal(saved.trip.id,f.trip.id);assert.equal(trips.get(f.trip.id).endDate,f.command.endDate);
 }finally{access.close()}
});

test('unknown appointment zone with exact literal local date, identity and time is preserved without a new gate',async t=>{
 const source={...form,planning:{}};
 const f=await setup(t,{source,edit:false});
 await completedConversion(f);
 const access=readOnly(f.directory);
 try{
  const trips=access.forOwner(owner).trips,command=approvalCommand(f),preview=trips.previewDateConversionApproval(command);
  assert.ok(preview.review.unresolved.some(finding=>finding.code==='APPOINTMENT_TIMING_UNRESOLVED'));
  assert.equal(preview.canApprove,true);assert.deepEqual(preview.blockers,[]);
  const result=trips.approveDateConversion(command,preview.previewFingerprint);
  const visit=trips.get(result.trip.id).view.days.flatMap(day=>day.schedule).find(e=>e.title===form.fixedAppointments[0].title);
  assert.equal(visit.start,'10:00');assert.equal(visit.end,'11:00');
 }finally{access.close()}
 const g=await setup(t,{source,edit:false});
 await completedConversion(g,{alter(answer){
  const visit=answer.days.flatMap(day=>day.schedule).find(e=>e.title===form.fixedAppointments[0].title);
  visit.start='11:00';visit.end='12:00';
 }});
 const other=readOnly(g.directory);
 try{
  const trips=other.forOwner(owner).trips,command=approvalCommand(g),preview=trips.previewDateConversionApproval(command);
  assert.equal(preview.canApprove,false);
  assert.throws(()=>trips.approveDateConversion(command,preview.previewFingerprint),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(trips.list(),[g.trip]);
 }finally{other.close()}
});
