import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,readFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {generalOperatorLaunchOptions,launchConfiguredOwnerGeneralWeb} from '../scripts/research-general-operator-web.mjs';
import {attachDateConversionTestHost} from '../scripts/research-general-date-conversion-test-host.mjs';
import {syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {openSessions} from '../server/account-sessions.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {ingestBookingMail} from '../server/booking-inbox.mjs';

const owner='test-conversion-host-owner',model='synthetic-only';
const privateDirectory=t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-date-host-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 return directory;
};
const settings={CHROME_BIN:'/test/chrome',RIHLA_GENERAL_OWNER_ID:owner,OPENAI_API_KEY:'never-forward'};
const setupFor=(directory,requestId,mode='--test-answer')=>{
 const setup=generalOperatorLaunchOptions([mode,directory,...(requestId?[requestId]:[])],settings);
 setup.options.testTransport=syntheticTravelerAnswerTransport;
 return setup;
};
async function launch(setup,observe){
 let observed=false;
 await launchConfiguredOwnerGeneralWeb(setup,{exportSite:()=>{},report:()=>{},launch:async(_directory,context)=>{
  observed=true;assert.equal(context.travelerAnswer,setup.options.travelerAnswer===true);await observe(context);
 }});
 assert.equal(observed,true);
}
const sourceForm={destination:'وجهة اختبار حرة',startDate:'2027-06-01',durationDays:3,
 planning:{zone:'Europe/Madrid'},travelerScenario:{preferences:'برنامج ثقافي مرن'},
 fixedAppointments:[{date:'2027-06-02',title:'موعد محمي',place:'متحف اختباري',start:600,duration:60}]};
async function saveSource(api,requestId){
 const input={...sourceForm,requestId},preview=api.preview(input);
 api.finalize(input,preview.binding);
 const state=await api.run(requestId,preview.binding);
 assert.equal(state.status,'completed');assert.equal(state.networkExecuted,false);
 const saved=api.trips.save(requestId,state.binding,'draft');
 const trip=api.trips.get(saved.trip.id),choice=trip.choices[0];
 assert.ok(choice);
 const edit={tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
 api.trips.approveEdit(edit,api.trips.previewEdit(edit).previewFingerprint);
 return {trip:api.trips.get(trip.id),state};
}
const choose=trip=>({tripId:trip.id,baseRevision:trip.revision,startDate:'2027-06-01',endDate:'2027-06-04'});
const lockBody=p=>({command:p.command,candidateFingerprint:p.candidateFingerprint,snapshotFingerprint:p.snapshotFingerprint});
const runBody=state=>({requestId:state.requestId,snapshotFingerprint:state.snapshotFingerprint});
const approvalCommand=(saved,state)=>({tripId:saved.trip.id,baseRevision:saved.trip.revision,requestId:state.requestId});
function counts(directory){
 const db=new DatabaseSync(join(directory,'general-operator-test.sqlite'),{readOnly:true});
 try{
  return {grants:db.prepare('SELECT COUNT(*) n FROM general_operator_grants').get().n,
   claims:db.prepare('SELECT request_id,grant_id,receipt FROM general_operator_requests WHERE claim_id IS NOT NULL ORDER BY claimed_at,request_id').all(),
   trips:db.prepare('SELECT id,revision FROM owned_trips').all()};
 }finally{db.close()}
}
function importConversionBooking(directory){
 const path=join(directory,'general-operator-test.sqlite'),domain='mail.rihla.invalid';
 const sessions=openSessions(path);sessions.provision(owner);
 const store=openOwnedStore(path,{ownerId:owner}),db=new DatabaseSync(path);
 try{
  const recipient=store.issueBookingMailAlias(null,domain).address;
  const markup={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'CONVERSION-SYNTHETIC',reservationStatus:'ReservationConfirmed',
   reservationFor:{'@type':'Hotel',name:'Synthetic stay',address:{addressLocality:sourceForm.destination}},checkinTime:'2027-06-02',checkoutTime:'2027-06-03'};
  assert.equal(ingestBookingMail(db,{recipient,deliveryId:'conversion-hotel',channel:'forward',issuerKey:'synthetic',html:'<script type="application/ld+json">'+JSON.stringify(markup)+'</script>'},{domain,key:Buffer.alloc(32,9),prepareAssociations:true}).added,1);
  return store.listBookingInboxItems()[0];
 }finally{db.close();store.close();sessions.close()}
}
function conversionBooking(directory){
 const store=openOwnedStore(join(directory,'general-operator-test.sqlite'),{ownerId:owner});
 try{return store.listBookingInboxItems()[0]}finally{store.close()}
}
function archive(directory,receipt){
 return readFileSync(join(directory,'general-operator-response-single_operator_test_request-'+receipt+'.json'));
}

test('actual test-answer owner launcher bridges saved edited draft through exact synthetic conversion and recovered approval',async t=>{
 const directory=privateDirectory(t),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('provider forbidden')});
 let saved,locked,aliasId,sourceAliasId,approval,originalBytes,convertedBytes;
 const setup=setupFor(directory);
 assert.equal(setup.options.env.OPENAI_API_KEY,undefined);
 await launch(setup,async({access,requestId})=>{
  const api=access.forOwner(owner),host=api.dateConversion;
  assert.ok(host);assert.equal(access.forOwner('foreign-owner').dateConversion,undefined);
  saved=await saveSource(api,requestId);
  const pending=importConversionBooking(directory);
  assert.equal(pending.association.state,'unmatched');
  assert.equal(pending.association.associationRevision,1);
  const originalRead=host.readSavedForSource(requestId,saved.trip.id,saved.trip.revision);
  assert.equal(originalRead.sourceRequestId,requestId);assert.equal(originalRead.currentRequestId,requestId);
  assert.deepEqual(api.readSavedForSource(requestId,saved.trip.id,saved.trip.revision),originalRead);
  assert.deepEqual(originalRead.dateContext,{requestId,startDate:'2027-06-01',endDate:null});
  sourceAliasId=api.createSession().requestId;
  const duplicateInput={...sourceForm,requestId:sourceAliasId},duplicatePreview=api.preview(duplicateInput);
  api.finalize(duplicateInput,duplicatePreview.binding);
  assert.equal((await api.run(sourceAliasId,duplicatePreview.binding)).requestId,requestId);
  assert.deepEqual(host.readSavedForSource(sourceAliasId,saved.trip.id,saved.trip.revision),originalRead);
  originalBytes=archive(directory,saved.state.receipt.receiptId);
  assert.throws(()=>host.prepare({...choose(saved.trip),grant:setup.options.grant}),{code:'REFERENCE_CONVERSION_INVALID'});
  const prepared=host.prepare(choose(saved.trip)),alias=host.prepare(choose(saved.trip));
  aliasId=alias.command.requestId;
  assert.equal(prepared.status,'date_conversion_request_prepared');
  assert.ok(prepared.estimate.reservedMicros>0);
  assert.equal(Object.hasOwn(prepared,'requestBody'),false);
  assert.throws(()=>host.lock({...lockBody(prepared),requestBody:{}}),{code:'REFERENCE_CONVERSION_INVALID'});
  locked=host.lock(lockBody(prepared));
  assert.equal(locked.status,'date_conversion_locked');
  assert.deepEqual(host.lock(lockBody(alias)),locked);
  assert.deepEqual(host.recover(aliasId),locked);
  assert.throws(()=>host.recover(saved.state.requestId),{code:'REFERENCE_CONVERSION_NOT_LOCKED'});
  await assert.rejects(host.run({...runBody(locked),model:'not-synthetic'}),{code:'REFERENCE_CONVERSION_INVALID'});
  await assert.rejects(host.run({...runBody(locked),snapshotFingerprint:'0'.repeat(64)}),{code:'REFERENCE_CONVERSION_STALE'});
  assert.equal(counts(directory).claims.length,1);
  assert.equal(counts(directory).grants,1);
  // Discard the first successful return as if the web response were lost.
  await host.run({...runBody(locked),requestId:aliasId});
  const recovered=host.recover(aliasId);
  assert.equal(recovered.status,'date_conversion_completed');assert.equal(recovered.requestId,locked.requestId);
  assert.equal(recovered.comparison.status,'date_conversion_projected');
  assert.equal(recovered.comparison.source.tripId,saved.trip.id);
  assert.deepEqual(Object.keys(recovered.comparison.source).sort((a,b)=>a.localeCompare(b)),['baseRevision','requestId','tripId']);
  assert.equal(recovered.comparison.proposed.period.endDate,'2027-06-04');
  assert.equal(Object.hasOwn(recovered,'snapshot'),false);
  assert.equal(Object.hasOwn(recovered,'result'),false);
  assert.equal(Object.hasOwn(recovered.receipt,'conversion'),false);
  assert.equal(recovered.networkExecuted,false);
  const rows=counts(directory);
  assert.equal(rows.claims.length,2);assert.equal(rows.grants,2);
  const original=rows.claims.find(row=>row.request_id===saved.state.requestId),converted=rows.claims.find(row=>row.request_id===locked.requestId);
  assert.notEqual(original.grant_id,converted.grant_id);
  const receipt=JSON.parse(converted.receipt);
  assert.equal(receipt.grantId,converted.grant_id);assert.equal(receipt.binding.requestId,locked.requestId);
  assert.equal(receipt.scope,'single_operator_test_request');
  convertedBytes=archive(directory,recovered.receipt.receiptId);
  assert.deepEqual(await host.run(runBody(locked)),recovered);
  assert.equal(counts(directory).grants,2);
  assert.deepEqual(api.trips.get(saved.trip.id),saved.trip);
  const command=approvalCommand(saved,recovered),preview=host.previewApproval(command);
  assert.equal(preview.canApprove,true);assert.equal(Object.hasOwn(preview,'archive'),false);
  assert.throws(()=>host.approve({command,previewFingerprint:preview.previewFingerprint,grant:{}}),{code:'REFERENCE_CONVERSION_INVALID'});
  approval={command,previewFingerprint:preview.previewFingerprint};
  // Discard approval response; next owner launcher must recover it.
  host.approve(approval);
  const matched=conversionBooking(directory);
  assert.deepEqual(matched.association.candidates,[{tripId:saved.trip.id,baseRevision:saved.trip.revision+1,reason:'lodging_overlap'}]);
  assert.equal(matched.association.associationRevision,2);
  assert.equal(api.trips.get(saved.trip.id).revision,saved.trip.revision+1);
  const current=host.readSavedForSource(saved.state.requestId,saved.trip.id,saved.trip.revision+1);
  assert.equal(current.currentRequestId,locked.requestId);assert.equal(current.sourceRequestId,saved.state.requestId);
  assert.deepEqual(host.readSavedForSource(sourceAliasId,saved.trip.id,saved.trip.revision+1),current);
  assert.deepEqual(current.dateContext,{requestId:locked.requestId,startDate:'2027-06-01',endDate:'2027-06-04'});
  assert.throws(()=>host.readSavedForSource(saved.state.requestId,saved.trip.id,saved.trip.revision),{code:'REFERENCE_CONVERSION_STALE'});
  assert.throws(()=>host.readSavedForSource(api.createSession().requestId,saved.trip.id),{code:'GENERAL_TRIP_NOT_FOUND'});
 });
 await launch(setupFor(directory,saved.state.requestId),async({access,requestId})=>{
  const api=access.forOwner(owner),host=api.dateConversion;
  assert.equal(requestId,saved.state.requestId);assert.ok(host);
  const before=counts(directory),recovered=host.recover(aliasId);
  assert.deepEqual(await host.run(runBody(locked)),recovered);
  const receipt=host.previewApproval(approval.command);
  assert.equal(receipt.status,'date_conversion_saved');
  assert.deepEqual(host.approve(approval),receipt);
  const matched=conversionBooking(directory);
  assert.equal(matched.association.associationRevision,2);
  const trip=api.trips.get(saved.trip.id);assert.equal(trip.endDate,'2027-06-04');
  assert.equal(trip.revision,saved.trip.revision+1);
  assert.deepEqual(api.trips.save(saved.state.requestId,saved.state.binding,'draft').trip,{id:trip.id,revision:trip.revision});
  assert.deepEqual(api.trips.listForRequest(saved.state.requestId),[trip]);
  const current=host.readSavedForSource(saved.state.requestId,trip.id,trip.revision);
  assert.deepEqual(current.trip,trip);assert.equal(current.currentRequestId,locked.requestId);
  assert.deepEqual(host.readSavedForSource(sourceAliasId,trip.id,trip.revision),current);
  assert.deepEqual(current.dateContext,{requestId:locked.requestId,startDate:'2027-06-01',endDate:'2027-06-04'});
  assert.equal(trip.readiness,'draft');assert.equal(trip.canApprove,false);
  const protectedVisit=trip.view.days.flatMap(day=>day.schedule).find(entry=>entry.title==='موعد محمي');
  assert.equal(protectedVisit.start,'10:00');
  assert.throws(()=>api.trips.previewEdit({tripId:trip.id,baseRevision:trip.revision,activityId:protectedVisit.id,proposedStart:615}),{code:'REFERENCE_EDIT_PROTECTED'});
  const choice=trip.choices[0];
  const edit={tripId:trip.id,baseRevision:trip.revision,activityId:choice.id,proposedStart:choice.proposedStart};
  api.trips.approveEdit(edit,api.trips.previewEdit(edit).previewFingerprint);
  const refreshed=conversionBooking(directory);
  assert.deepEqual(refreshed.association.candidates,[{tripId:trip.id,baseRevision:trip.revision+1,reason:'lodging_overlap'}]);
  assert.equal(refreshed.association.associationRevision,3);
  assert.deepEqual(host.approve(approval),receipt);
  assert.deepEqual(conversionBooking(directory),refreshed);
  const edited=host.readSavedForSource(saved.state.requestId,trip.id,trip.revision+1);
  assert.equal(edited.trip.revision,trip.revision+1);assert.deepEqual(edited.dateContext,current.dateContext);
  assert.throws(()=>host.readSavedForSource(saved.state.requestId,trip.id,trip.revision),{code:'REFERENCE_CONVERSION_STALE'});
  const after=counts(directory);assert.equal(after.grants,before.grants);assert.deepEqual(after.claims,before.claims);
  assert.equal(after.trips.length,1);
  assert.deepEqual(archive(directory,saved.state.receipt.receiptId),originalBytes);
  assert.deepEqual(archive(directory,recovered.receipt.receiptId),convertedBytes);
 });
 // The browser's --recover host must not need the synthetic dates adapter,
 // a current grant, rates or transport to read the approved, edited trip.
 const beforeRead=counts(directory);
 const readSetup={directory,owner,requestId:saved.state.requestId,executablePath:'/test/chrome',
  testOnly:true,recoveryOnly:true,options:{testOnly:true,reopen:true,recoveryOnly:true,model,env:{}}};
 await launch(readSetup,async({access,requestId,recoveryOnly})=>{
  assert.equal(recoveryOnly,true);
  const api=access.forOwner(owner);
  assert.equal(api.dateConversion,undefined);
  const current=api.readSavedForSource(requestId,saved.trip.id);
  assert.equal(current.sourceRequestId,saved.state.requestId);
  assert.equal(current.currentRequestId,locked.requestId);
  assert.equal(current.trip.revision,saved.trip.revision+2);
  assert.deepEqual(current.dateContext,{requestId:locked.requestId,startDate:'2027-06-01',endDate:'2027-06-04'});
  assert.deepEqual(api.readSavedForSource(sourceAliasId,saved.trip.id,current.trip.revision),current);
  assert.throws(()=>api.readSavedForSource(requestId,saved.trip.id,saved.trip.revision),{code:'REFERENCE_CONVERSION_STALE'});
  assert.throws(()=>access.forOwner('foreign-owner').readSavedForSource(requestId,saved.trip.id),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  assert.throws(()=>api.readSavedForSource(locked.requestId,saved.trip.id));
  assert.throws(()=>api.readSavedForSource(requestId,saved.trip.id,1),{code:'REFERENCE_CONVERSION_INVALID'});
 });
 assert.deepEqual(counts(directory),beforeRead);
 assert.deepEqual(archive(directory,saved.state.receipt.receiptId),originalBytes);
 assert.deepEqual(archive(directory,JSON.parse(beforeRead.claims.find(row=>row.request_id===locked.requestId).receipt).receiptId),convertedBytes);
 assert.equal(network.mock.callCount(),0);
 assert.equal(existsSync(join(directory,'general-operator.sqlite')),false);
 assert.equal(existsSync(join(directory,'general-operator-usage.sqlite')),false);
});

test('restart can claim a previously locked conversion without an estimate from a recovery-only reader',async t=>{
 const directory=privateDirectory(t);let saved,draft;
 await launch(setupFor(directory),async({access,requestId})=>{
  saved=await saveSource(access.forOwner(owner),requestId);
 });
 const read=openGeneralOperatorAccess(directory,{testOnly:true,travelerAnswer:true,model,reopen:true,recoveryOnly:true,env:{}});
 try{
  const api=read.forOwner(owner);
  const before=counts(directory),source=api.readSavedForSource(saved.state.requestId,saved.trip.id,saved.trip.revision);
  assert.equal(source.currentRequestId,saved.state.requestId);
  assert.deepEqual(source.trip,saved.trip);
  assert.deepEqual(source.dateContext,{requestId:saved.state.requestId,startDate:'2027-06-01',endDate:null});
  assert.deepEqual(counts(directory),before);
  const command={...choose(saved.trip),requestId:api.createSession().requestId};
  const candidate=api.trips.prepareDateConversion(command);
  draft=api.prepareDateConversionRequest(command,candidate.candidateFingerprint);
  assert.equal(draft.estimate,null);assert.equal(draft.ratesFingerprint,null);
  api.lockDateConversionRequest(command,candidate.candidateFingerprint,draft.snapshotFingerprint);
 }finally{read.close()}
 await launch(setupFor(directory,saved.state.requestId),async({access})=>{
  const host=access.forOwner(owner).dateConversion,state=host.recover(draft.target.requestId);
  assert.equal(state.status,'date_conversion_locked');
  const result=await host.run(runBody(state));assert.equal(result.status,'date_conversion_completed');
  assert.equal(counts(directory).claims.length,2);
 });
});

test('conversion host cannot attach to live, ordinary, recovery-only or foreign configuration',async t=>{
 const directory=privateDirectory(t),base=setupFor(directory);
 const fake={forOwner(){throw new Error('must not open')},close(){}};
 for(const setup of [
  {...base,testOnly:false},{...base,recoveryOnly:true},{...base,owner:'other'},
  {...base,options:{...base.options,liveEnabled:true}},{...base,options:{...base.options,travelerAnswer:false}},
  {...base,options:{...base.options,model:'different-model'}},{...base,options:{...base.options,recoveryOnly:true}}
 ])assert.throws(()=>attachDateConversionTestHost(fake,setup),{code:'GENERAL_OPERATOR_CONVERSION_TEST_HOST_REQUIRED'});
 await launch(setupFor(directory,undefined,'--test'),async({access})=>assert.equal(access.forOwner(owner).dateConversion,undefined));
});


test('saved read binding rejects a different completed source trip belonging to the same owner',async t=>{
 const directory=privateDirectory(t);
 await launch(setupFor(directory),async({access,requestId})=>{
  const api=access.forOwner(owner),host=api.dateConversion,first=await saveSource(api,requestId);
  const otherId=api.createSession().requestId,input={...sourceForm,destination:'وجهة أخرى',requestId:otherId};
  const preview=api.preview(input);api.finalize(input,preview.binding);
  const second=await api.run(otherId,preview.binding),other=api.trips.save(otherId,second.binding,'draft');
  assert.notEqual(other.trip.id,first.trip.id);
  assert.throws(()=>host.readSavedForSource(requestId,other.trip.id),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.throws(()=>host.readSavedForSource(otherId,first.trip.id),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.throws(()=>api.readSavedForSource(requestId,other.trip.id),{code:'GENERAL_TRIP_NOT_FOUND'});
  assert.equal(counts(directory).trips.length,2);
 });
});
