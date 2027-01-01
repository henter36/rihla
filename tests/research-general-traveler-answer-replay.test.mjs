import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {readGeneralOperatorStore} from '../scripts/research-general-operator-readback.mjs';
import {openGeneralOperatorLedger} from '../server/reference-general-operator-ledger.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {travelerAnswerSnapshot} from '../server/reference-traveler-answer-snapshot.mjs';
import {prepareTravelerAnswerRequest} from '../server/reference-general-operator-budget.mjs';
import {syntheticTravelerAnswer,syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {replayNativeTravelerArchive,replayAllNativeTravelerArchives,withNativeTravelerArchiveCopy} from '../scripts/research-general-traveler-answer-replay.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='private-test-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const input={origin:'PRIVATE ORIGIN',destination:'PRIVATE DESTINATION',startDate:'2027-06-01',endDate:'2027-06-03',
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'},travelerScenario:{returnCity:'PRIVATE ORIGIN'},
 fixedAppointments:[{date:'2027-06-01',title:'PRIVATE FIXED',place:'PRIVATE MUSEUM',start:600,duration:60}]};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(n=>!n.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));
function initialEdit(trip,replacement){
 if(replacement){
  const choice=trip.activityChoices.find(item=>item.optionIds.length);
  assert.ok(choice);
  return {tripId:trip.id,baseRevision:trip.revision,kind:'replace_activity',activityId:choice.activityId,optionId:choice.optionIds[0]};
 }
 const choice=trip.choices[0];
 return {tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
}
async function setup(t,{saved=false,form=input,other=false,badFirst=false,foreign=false,alterAnswer=null,savedReplacement=false}={}){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-replay-test-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-only',
  model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:2,perRequestMicros:10000000,totalMicros:20000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0;
 const access=openGeneralOperatorAccess(directory,{testOnly:true,model,grant,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{
   calls++;
   if(badFirst&&calls===1){
    const raw={...syntheticTravelerAnswer(body),status:'incomplete'};
    callbacks.onRawResponse(Buffer.from(JSON.stringify(raw)),{httpStatus:200,providerRequestId:null});
    return raw;
   }
   if(alterAnswer){
    const raw=syntheticTravelerAnswer(body),part=raw.output[0].content[0],answer=JSON.parse(part.text);
    alterAnswer(answer);part.text=JSON.stringify(answer);
    callbacks.onRawResponse(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
    return raw;
   }
   return syntheticTravelerAnswerTransport(body,callbacks);
  }});
 let requestId,trip=null,otherTrip=null;
 try{
  const api=access.forOwner(owner),session=api.createSession();
  requestId=session.requestId;
  const value={...form,requestId},preview=api.preview(value);
  api.finalize(value,preview.binding);
  const state=await api.run(requestId,preview.binding);
  assert.equal(state.status,'completed');
  if(saved||savedReplacement){
   const written=api.trips.save(requestId,state.binding,'draft');
   const first=api.trips.get(written.trip.id),command=initialEdit(first,savedReplacement);
   const edit=api.trips.previewEdit(command);
   api.trips.approveEdit(command,edit.previewFingerprint);
   trip=api.trips.get(first.id);
  }
  if(other){
   const second=api.createSession(),value={...form,destination:'OTHER PRIVATE DESTINATION',requestId:second.requestId};
   const next=api.preview(value);
   api.finalize(value,next.binding);
   const result=await api.run(second.requestId,next.binding);
   assert.equal(result.status,'completed');
   const written=api.trips.save(second.requestId,result.binding,'draft');
   otherTrip=api.trips.get(written.trip.id);
  }
 }finally{access.close()}
 if(foreign){
  const secondAccess=openGeneralOperatorAccess(directory,{testOnly:true,reopen:true,model,grant:{...grant,grantId:randomUUID(),ownerId:'foreign-owner'},travelerAnswer:true,
   env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
   testTransport:async(body,callbacks)=>{calls++;return syntheticTravelerAnswerTransport(body,callbacks)}});
  try{
   const api=secondAccess.forOwner('foreign-owner'),session=api.createSession(),value={...form,destination:'FOREIGN PRIVATE DESTINATION',requestId:session.requestId};
   const preview=api.preview(value);
   api.finalize(value,preview.binding);
   assert.equal((await api.run(session.requestId,preview.binding)).status,'completed');
  }finally{secondAccess.close()}
 }
 const [claim]=readGeneralOperatorStore(directory,owner,{testOnly:true,requestIds:[requestId]}).claims;
 return {directory,requestId,sha256:claim.original.sha256,trip,otherTrip,calls:()=>calls};
}
const replay=f=>replayNativeTravelerArchive(f.directory,owner,f.requestId,f.sha256,{testOnly:true});
test('native archive replay saves a draft and exercises alternatives, fixed visit, time edit, restart and exact replay off the source',async t=>{
 const f=await setup(t),before=contents(f.directory);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const [claim]=readGeneralOperatorStore(f.directory,owner,{testOnly:true,requestIds:[f.requestId]}).claims;
 assert.equal(claim.review.content.originalFieldsPreserved,true);
 assert.equal(claim.review.content.travel.outbound.flightOptions,2);
 assert.equal(claim.review.content.lodging.options,2);
 assert.equal(claim.review.content.evidence.claims,0);
 assert.doesNotMatch(JSON.stringify(claim.review.content),/PRIVATE|private-test-owner|2027-06/);
 const proof=await replay(f);
 assert.equal(proof.status,'passed');assert.equal(proof.source,'synthetic_archive');
 assert.equal(proof.savedPreviously,false);assert.equal(proof.initialRevision,2);
 assert.deepEqual(proof.sourceAnswerContent,{...claim.review.content,reopenedProjectionUnchanged:true,initialSavedViewMatched:true});
 assert.deepEqual(proof.sourceAnswerContent.program.scheduledPrices,{pricesProvided:0,pricesUnknown:4,pricesZero:0,pricesWithoutObservedAt:0});
 assert.equal(proof.finalRevision,6);assert.equal(proof.days,3);
 assert.equal(proof.travel.status,'saved');assert.equal(proof.lodging.status,'saved');assert.equal(proof.visitTime.status,'saved');
 assert.deepEqual(proof.appointments,{owned:1,represented:1,rejected:1,structuralRejected:1,unresolved:0});
 assert.equal(proof.activityEdit.status,'saved');assert.equal(proof.activityEdit.kind,'remove_activity');
 assert.equal(proof.exactReplays,4);assert.equal(proof.reopened,true);
 assert.equal(proof.archiveUnchanged,true);assert.equal(proof.sourceUnchanged,true);assert.equal(proof.claimLedgerUnchanged,true);
 assert.equal(proof.networkRequests,0);assert.equal(fetch.mock.callCount(),0);assert.equal(f.calls(),1);
 assert.deepEqual(contents(f.directory),before);
 assert.doesNotMatch(JSON.stringify(proof),/PRIVATE|private-test-owner|2027-06|[a-f0-9]{64}/);
});
test('existing edited trip is opened at its actual revision; exercises do not overwrite its source revision',async t=>{
 const f=await setup(t,{saved:true}),before=contents(f.directory),proof=await replay(f);
 assert.equal(proof.savedPreviously,true);assert.equal(proof.initialRevision,f.trip.revision);
 assert.equal(proof.sourceAnswerContent.originalFieldsPreserved,true);
 assert.equal(proof.sourceAnswerContent.reopenedProjectionUnchanged,true);
 assert.equal(proof.sourceAnswerContent.initialSavedViewMatched,null);
 assert.equal(proof.finalRevision,proof.initialRevision+proof.exactReplays);
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),1);
});
test('an edit accepted with unresolved main travel reopens from its original receipt',async t=>{
 const form={...input,startDate:'2027-02-28',endDate:'2027-03-01',fixedAppointments:[]};
 const f=await setup(t,{form,saved:true,alterAnswer:answer=>{
  Object.assign(answer.outbound.recommended,{departure:'2027-02-29T09:00:00+01:00',arrival:'2027-02-29T13:00:00+01:00'});
  answer.days[0].schedule=[];
  Object.assign(answer.days[1].schedule[0],{start:'10:30',end:'11:00',durationMinutes:30});
 }}),before=contents(f.directory);
 assert.equal(f.trip.revision,3);
 assert.equal(f.trip.view.days[1].schedule[0].start,'10:15');
 assert.ok(f.trip.review.unresolved.some(item=>item.code==='TRAVEL_TIMING_UNRESOLVED'&&item.id==='outbound'));
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const proof=await replay(f);
 assert.equal(proof.initialRevision,3);assert.equal(proof.reopened,true);
 assert.equal(proof.archiveUnchanged,true);assert.equal(proof.sourceUnchanged,true);
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),1);assert.equal(fetch.mock.callCount(),0);
});

test('wrong owner, missing request or wrong exact digest cannot select an archive',async t=>{
 const f=await setup(t),before=contents(f.directory);
 for(const [o,id,hash] of [['other',f.requestId,f.sha256],[owner,randomUUID(),f.sha256],[owner,f.requestId,'a'.repeat(64)]]){
  await assert.rejects(replayNativeTravelerArchive(f.directory,o,id,hash,{testOnly:true}));
 }
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),1);
});
test('destination only, no flight/lodging alternatives and no dated visit are reported as unavailable, not passed edits',async t=>{
 const f=await setup(t,{form:{destination:'PRIVATE DESTINATION'}}),proof=await replay(f);
 assert.equal(proof.days,0);assert.equal(proof.travel.status,'no_candidate');
 assert.equal(proof.lodging.status,'no_candidate');assert.equal(proof.visitTime.status,'no_candidate');
 assert.equal(proof.activityEdit.status,'no_candidate');assert.equal(proof.activityEdit.kind,null);
 assert.equal(proof.exactReplays,0);assert.equal(proof.initialRevision,proof.finalRevision);
 assert.equal(proof.sourceUnchanged,true);assert.equal(f.calls(),1);
});

test('archive with unknown visit times exercises a stored structural alternative without inventing time or moving the fixed appointment',async t=>{
 const f=await setup(t,{alterAnswer:answer=>{
  for(const day of answer.days){
   for(const entry of day.schedule){
    if(entry.title!=='PRIVATE FIXED'){entry.start=null;entry.end=null;entry.durationMinutes=null}
   }
  }
  const day=answer.days[0],flexible=day.schedule.find(entry=>entry.title!=='PRIVATE FIXED');
  day.optionalIdeas.push({...structuredClone(flexible),title:'PRIVATE OVERLAPPING IDEA',start:'10:30',end:'11:30',durationMinutes:60},
   {...structuredClone(flexible),title:'PRIVATE UNKNOWN IDEA'});
 }}),before=contents(f.directory);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const proof=await replay(f);
 assert.equal(proof.visitTime.status,'no_candidate');
 assert.equal(proof.activityEdit.status,'saved');assert.equal(proof.activityEdit.kind,'replace_activity');
 assert.ok(proof.activityEdit.blocked>=1);
 assert.deepEqual(proof.appointments,{owned:1,represented:1,rejected:1,structuralRejected:2,unresolved:0});
 assert.equal(proof.exactReplays,3);assert.equal(proof.reopened,true);
 assert.doesNotMatch(JSON.stringify(proof),/PRIVATE|[a-f0-9]{64}/);
 assert.deepEqual(contents(f.directory),before);
 assert.equal(fetch.mock.callCount(),0);assert.equal(f.calls(),1);
});

test('archive already saved with a replacement keeps the source revision and restores the unused original idea in the copy',async t=>{
 const f=await setup(t,{form:{...input,endDate:input.startDate},savedReplacement:true,alterAnswer:answer=>{
  const day=answer.days[0],flexible=day.schedule.find(entry=>entry.title!=='PRIVATE FIXED');
  flexible.start=null;flexible.end=null;flexible.durationMinutes=null;
  day.optionalIdeas.push({...structuredClone(flexible),title:'PRIVATE FIRST IDEA'},
   {...structuredClone(flexible),title:'PRIVATE SECOND IDEA'});
 }}),before=contents(f.directory);
 assert.equal(f.trip.revision,3);assert.equal(f.trip.view.days[0].optionalIdeas.length,1);
 const proof=await replay(f);
 assert.equal(proof.initialRevision,3);assert.equal(proof.activityEdit.kind,'replace_activity');
 assert.equal(proof.activityEdit.status,'saved');assert.equal(proof.visitTime.status,'no_candidate');
 assert.equal(proof.finalRevision,3+proof.exactReplays);assert.equal(proof.reopened,true);
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),1);
});

test('batch replays only the selected owner receipts, with independent copies and no private content in the report',async t=>{
 const f=await setup(t,{other:true,foreign:true}),before=contents(f.directory);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const proof=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true});
 assert.equal(proof.status,'passed');
 assert.deepEqual(proof.counts,{total:2,passed:2,skipped:0,failed:0});
 assert.deepEqual(proof.results.map(row=>row.ordinal),[1,2]);
 assert.equal(proof.results.filter(row=>row.proof.savedPreviously).length,1);
 assert.ok(proof.results.every(row=>row.proof.sourceUnchanged&&row.proof.archiveUnchanged&&row.proof.claimLedgerUnchanged&&row.proof.reopened));
 assert.equal(proof.sourceLedgerUnchanged,true);assert.equal(proof.networkRequests,0);
 assert.doesNotMatch(JSON.stringify(proof),/PRIVATE|private-test-owner|foreign-owner|2027-06|[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/);
 const empty=await replayAllNativeTravelerArchives(f.directory,'unknown-owner',{testOnly:true});
 assert.equal(empty.status,'no_eligible');assert.deepEqual(empty.counts,{total:0,passed:0,skipped:0,failed:0});
 assert.equal(fetch.mock.callCount(),0);assert.equal(f.calls(),3);assert.deepEqual(contents(f.directory),before);
});
test('batch reports an unsaveable response separately and continues to a saveable original',async t=>{
 const f=await setup(t,{other:true,badFirst:true}),before=contents(f.directory);
 const proof=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true});
 assert.equal(proof.status,'partial');assert.deepEqual(proof.counts,{total:2,passed:1,skipped:1,failed:0});
 assert.ok(proof.results.some(row=>row.status==='skipped'&&row.reason==='draft_unavailable'));
 assert.ok(proof.results.some(row=>row.status==='passed'&&row.proof.reopened));
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),2);
});
test('batch reports a missing archived byte file as a failure without stopping another receipt',async t=>{
 const f=await setup(t,{other:true}),[row]=readGeneralOperatorStore(f.directory,owner,{testOnly:true,requestIds:[f.requestId]}).claims;
 rmSync(join(f.directory,'general-operator-response-single_operator_test_request-'+row.receiptId+'.json'));
 const before=contents(f.directory),proof=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true});
 assert.equal(proof.status,'failed');assert.deepEqual(proof.counts,{total:2,passed:1,skipped:0,failed:1});
 assert.ok(proof.results.some(result=>result.status==='failed'&&result.reason==='archive_unavailable'));
 assert.ok(proof.results.some(result=>result.status==='passed'&&result.proof.reopened));
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),2);
});

test('batch diagnoses a failed saved-trip read without exposing private fields or stopping another receipt',async t=>{
 const f=await setup(t,{saved:true,other:true});
 // Damage only the synthetic saved projection; the original receipt and
 // response remain eligible. The disposable replay must refuse this trip.
 const db=new DatabaseSync(join(f.directory,'general-operator-test.sqlite'));
 try{
  assert.equal(db.prepare("UPDATE owned_trips SET body=json_set(body,'$.trip.archiveSha256',?) WHERE id=?").run('a'.repeat(64),f.trip.id).changes,1);
 }finally{db.close()}
 const before=contents(f.directory);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('PRIVATE NETWORK FORBIDDEN')});
 const proof=await replayAllNativeTravelerArchives(f.directory,owner,{testOnly:true});
 assert.equal(proof.status,'failed');
 assert.deepEqual(proof.counts,{total:2,passed:1,skipped:0,failed:1});
 const failed=proof.results.find(row=>row.status==='failed');
 assert.equal(failed.reason,'replay_failed');
 assert.equal(failed.phase,'save_read');
 assert.ok(proof.results.some(row=>row.status==='passed'&&row.proof.reopened));
 assert.doesNotMatch(JSON.stringify(proof),/PRIVATE|private-test-owner|2027-06|[a-f0-9]{64}/);
 assert.deepEqual(contents(f.directory),before);
 assert.equal(fetch.mock.callCount(),0);assert.equal(f.calls(),2);
});

// Exercise the exact production-shaped *local archive format* without ever
// calling the live access transport. Only a synthetic receipt in a temp DB.
test('owner CLI path consumes a live-shaped archive without a grant or provider, retaining even an invalid approval file',async t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-replay-live-shape-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const now=Date.now(),clock=()=>now,base={testOnly:false,liveEnabled:true,rates,clock};
 openGeneralOperatorLedger(directory,{...base,grant:null}).close();
 const report=prepareTravelerAnswerRequest(input,{model,rates,inputTokenAllowance:500000,createdAt:now});
 const grant={grantId:randomUUID(),scope:'operator_live',storageDirectory:directory,ownerId:owner,decisionRef:'synthetic-only',
  model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:[report.requestFingerprint],
  taskFingerprint:report.taskFingerprint,ratesFingerprint:jsonHash(rates)};
 const ledger=openGeneralOperatorLedger(directory,{...base,reopen:true,grant,validateGrant:()=>{}});
 let requestId;
 try{
  const api=ledger.forOwner(owner),session=api.createSession();
  requestId=session.requestId;
  const snapshot=travelerAnswerSnapshot(buildGeneralCalibrationPreview({...input,requestId},{model,runId:session.runId,createdAt:now}));
  api.lockSnapshot(snapshot);
  const {runId,requestFingerprint,inputFingerprint}=snapshot;
  const binding={requestId,runId,requestFingerprint,inputFingerprint,snapshotFingerprint:jsonHash(snapshot)};
  const claim=api.claim(requestId,binding);
  assert.equal(claim.claimed,true);
  const raw=syntheticTravelerAnswer(snapshot.requestBody);
  claim.preserve(Buffer.from(JSON.stringify(raw,null,2)),{httpStatus:200,providerRequestId:null});
  api.complete(requestId,claim.claimToken,raw);
 }finally{ledger.close()}
 const [row]=readGeneralOperatorStore(directory,owner,{requestIds:[requestId]}).claims;
 writeFileSync(join(directory,'general-operator-approval.json'),'not a usable grant',{mode:0o600});
 const before=contents(directory),fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const proof=await replayNativeTravelerArchive(directory,owner,requestId,row.original.sha256);
 assert.equal(proof.source,'provider_archive'); // denotes storage scope, not an actual provider call in this fixture
 assert.equal(proof.exactReplays,4);assert.equal(proof.sourceUnchanged,true);
 assert.deepEqual(contents(directory),before);assert.equal(fetch.mock.callCount(),0);
 assert.equal(existsSync(join(directory,'general-operator-usage.sqlite')),false);
 assert.equal(existsSync(join(directory,'general-operator-operations.sqlite')),false);
 const script=fileURLToPath(new URL('../scripts/research-general-traveler-answer-replay.mjs',import.meta.url));
 const run=selectedOwner=>spawnSync(process.execPath,[script,'--all',directory],{encoding:'utf8',env:{RIHLA_GENERAL_OWNER_ID:selectedOwner}});
 const batch=run(owner),empty=run('unknown-owner');
 assert.equal(batch.status,0,batch.stderr);
 assert.deepEqual(JSON.parse(batch.stdout).counts,{total:1,passed:1,skipped:0,failed:0});
 assert.equal(empty.status,1,empty.stderr);assert.equal(JSON.parse(empty.stdout).status,'no_eligible');
 assert.deepEqual(contents(directory),before);
});

const withCopy=(f,fn)=>withNativeTravelerArchiveCopy(f.directory,owner,f.requestId,f.sha256,fn,{testOnly:true});
const refused={code:'GENERAL_NATIVE_REPLAY_INVALID'};
function assertScoped(settings,f){
 assert.equal(settings.recoveryOnly,true);
 assert.equal(settings.travelerAnswer,true);
 assert.equal(settings.owner,owner);
 assert.equal(settings.requestId,f.requestId);
 assert.throws(()=>settings.access.forOwner('another-owner'),refused);
 const api=settings.access.forOwner(owner);
 for(const name of ['createSession','preview','finalize','run'])assert.throws(()=>api[name](),refused);
 assert.throws(()=>api.recover(f.otherTrip.requestId),refused);
 assert.throws(()=>api.result(f.otherTrip.requestId),refused);
 assert.throws(()=>api.trips.save(f.otherTrip.requestId,{}),refused);
 assert.throws(()=>api.trips.get(f.otherTrip.id),refused);
 assert.throws(()=>api.trips.previewEdit({tripId:f.otherTrip.id}),refused);
 assert.throws(()=>api.trips.approveEdit({tripId:f.otherTrip.id},'wrong'),refused);
 return api;
}
test('shared copy capability is bounded to selected request, hides other saved trips, supports restart and expires',async t=>{
 const f=await setup(t,{other:true}),before=contents(f.directory);
 const fetch=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 let exposed;
 const report=await withCopy(f,async settings=>{
  exposed=settings;
  const api=assertScoped(settings,f);
  assert.deepEqual(api.trips.list(),[]);
  const recovered=api.recover(f.requestId);
  const saved=api.trips.save(f.requestId,recovered.binding,'draft');
  const trip=api.trips.get(saved.trip.id),choice=trip.choices[0];
  assert.deepEqual(api.trips.list(),[trip]);
  const command={tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  const edit=api.trips.previewEdit(command),applied=api.trips.approveEdit(command,edit.previewFingerprint);
  const final=api.trips.get(trip.id),raw=api.result(f.requestId);
  assert.deepEqual(trip.view,raw.travelerAnswer.view);
  settings.reopen();
  assert.deepEqual(api.trips.list(),[final]);
  assert.deepEqual(api.trips.approveEdit(command,edit.previewFingerprint),applied);
  const recoveredRaw=api.result(f.requestId);
  assert.deepEqual(recoveredRaw.response,raw.response);
  assert.deepEqual(recoveredRaw.travelerAnswer.view,raw.travelerAnswer.view);
  assertScoped(settings,f);
  await Promise.resolve();
  return {revision:final.revision};
 });
 assert.equal(report.proof.revision,3);
 assert.equal(report.archiveUnchanged,true);assert.equal(report.sourceUnchanged,true);
 assert.equal(report.claimLedgerUnchanged,true);
 assert.throws(()=>exposed.access.forOwner(owner),refused);
 assert.throws(()=>exposed.reopen(),refused);
 assert.equal(fetch.mock.callCount(),0);assert.equal(f.calls(),2);
 assert.deepEqual(contents(f.directory),before);
});
test('callback failure revokes retained methods and leaves no private copy or source writes',async t=>{
 const f=await setup(t,{saved:true}),before=contents(f.directory);
 const copies=()=>readdirSync(tmpdir()).filter(n=>n.startsWith('rihla-native-replay-')).sort((a,b)=>a.localeCompare(b));
 const existing=copies();
 let retained;
 await assert.rejects(withCopy(f,settings=>{
  retained=settings.access.forOwner(owner);
  assert.deepEqual(retained.trips.list(),[f.trip]);
  throw new Error('browser failure');
 }),/browser failure/);
 assert.throws(()=>retained.recover(f.requestId),refused);
 assert.throws(()=>retained.trips.list(),refused);
 assert.deepEqual(copies(),existing);
 assert.deepEqual(contents(f.directory),before);assert.equal(f.calls(),1);
});
