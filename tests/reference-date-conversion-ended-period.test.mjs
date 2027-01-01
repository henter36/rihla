import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='ended-period-test-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const env={RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(n=>!n.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));
function claimRow(directory,id){
 const db=new DatabaseSync(join(directory,'general-operator-test.sqlite'),{readOnly:true});
 try{return db.prepare('SELECT receipt,claim_id,reserved_micros,result FROM general_operator_requests WHERE request_id=?').get(id)}
 finally{db.close()}
}
async function setup(t,scenario={}){
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'rihla-ended-period-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 let at=Date.parse('2027-05-31T12:00:00Z'),calls=0;
 const clock=()=>at;
 const grant=()=>({grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,decisionRef:model,
  model,approvedAt:at-1000,expiresAt:at+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)});
 const transport=async(body,callbacks)=>{calls++;return syntheticTravelerAnswerTransport(body,callbacks)};
 const options={testOnly:true,model,travelerAnswer:true,env,clock};
 const first=openGeneralOperatorAccess(directory,{...options,grant:grant(),testTransport:transport});
 let source,trip,draft,locked;
 try{
  const api=first.forOwner(owner),requestId=api.createSession().requestId;
  const input={requestId,destination:'PRIVATE DESTINATION',startDate:'2027-06-01',durationDays:4,travelerScenario:scenario};
  const preview=api.preview(input);api.finalize(input,preview.binding);
  source=await api.run(requestId,preview.binding);
  const saved=api.trips.save(requestId,source.binding,'draft');trip=api.trips.get(saved.trip.id);
  const command={tripId:trip.id,baseRevision:trip.revision,requestId:api.createSession().requestId,
   startDate:'2027-06-01',endDate:'2027-06-04'};
  const candidate=api.trips.prepareDateConversion(command);
  draft=api.prepareDateConversionRequest(command,candidate.candidateFingerprint);
  locked=api.lockDateConversionRequest(command,draft.candidateFingerprint,draft.snapshotFingerprint);
 }finally{first.close()}
 const open=(testTransport=transport)=>openGeneralOperatorAccess(directory,{...options,reopen:true,testTransport,
  grant:{...grant(),requestFingerprints:[draft.requestFingerprint],taskFingerprint:draft.taskIdentity.fingerprint,
   conversionLogicalFingerprint:draft.logicalFingerprint}});
 const read=()=>openGeneralOperatorAccess(directory,{...options,reopen:true,recoveryOnly:true});
 return {directory,source,trip,draft,locked,open,read,calls:()=>calls,setTime:value=>{at=Date.parse(value)}};
}

test('an entirely elapsed conversion cannot claim or reserve budget even with a fresh exact grant',async t=>{
 const f=await setup(t,{returnArrivalDate:'2027-06-04',returnArrivalZone:'Europe/Madrid'});
 const network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 f.setTime('2027-06-05T13:00:00Z');
 const access=f.open(),before=contents(f.directory);
 try{
  const api=access.forOwner(owner),id=f.locked.requestId;
  await assert.rejects(api.runDateConversion(id,f.draft.snapshotFingerprint),{code:'REFERENCE_CONVERSION_PERIOD_ENDED'});
  assert.deepEqual({...claimRow(f.directory,id)},{receipt:null,claim_id:null,reserved_micros:null,result:null});
  assert.deepEqual(api.recoverDateConversionRequest(id),f.locked);
  assert.deepEqual(api.trips.get(f.trip.id),f.trip);
 }finally{access.close()}
 assert.equal(f.calls(),1);assert.equal(network.mock.callCount(),0);
 // The archived source is unchanged; closing SQLite may checkpoint WAL.
 const archive=Object.keys(before).find(name=>name.includes(f.source.receipt.receiptId));
 assert.ok(archive);assert.deepEqual(readFileSync(join(f.directory,archive)),before[archive]);
});

test('an in-progress trip is not refused and its conversion receipt remains recoverable after its dates pass',async t=>{
 const f=await setup(t);
 f.setTime('2027-06-03T13:00:00Z');
 const access=f.open();let state;
 try{
  state=await access.forOwner(owner).runDateConversion(f.locked.requestId,f.draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_completed');
  assert.equal(state.networkExecuted,false);
 }finally{access.close()}
 const before=contents(f.directory),network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 f.setTime('2027-07-01T13:00:00Z');
 const read=f.read();
 try{
  const api=read.forOwner(owner);
  assert.deepEqual(await api.runDateConversion(f.locked.requestId,f.draft.snapshotFingerprint),state);
  assert.equal(api.dateConversionResult(f.locked.requestId).status,'date_conversion_projected');
 }finally{read.close()}
 assert.equal(f.calls(),2);assert.equal(network.mock.callCount(),0);
 assert.deepEqual(contents(f.directory),before);
});

test('new conversion respects the earliest possible local day and unresolved overnight or date-line return',async t=>{
 for(const [scenario,at] of [
  [{returnArrivalDate:'2027-06-04',returnArrivalZone:'Europe/Madrid'},'2027-06-05T11:59:59Z'],
  [{},'2027-06-06T11:59:59Z'],
  [{dateLineCrossing:true,returnArrivalDate:'2027-06-06',returnArrivalZone:'Pacific/Kiritimati'},'2027-06-06T13:00:00Z'],
  [{dateLineCrossing:true},'2027-06-06T13:00:00Z']
 ]){
  const f=await setup(t,scenario);f.setTime(at);
  const access=f.open();
  try{
   const state=await access.forOwner(owner).runDateConversion(f.locked.requestId,f.draft.snapshotFingerprint);
   assert.equal(state.status,'date_conversion_completed');
   assert.equal(state.receipt.conversion.context.startDate,'2027-06-01');
   assert.equal(state.receipt.conversion.context.endDate,'2027-06-04');
   assert.equal(state.receipt.conversion.context.travelerScenario?.returnArrivalDate,scenario.returnArrivalDate);
  }finally{access.close()}
  assert.equal(f.calls(),2);
 }
});

test('an unknown-outcome receipt survives expiration of the travel period without another transport',async t=>{
 const f=await setup(t);let attempts=0;
 const access=f.open(async()=>{attempts++;throw new Error('synthetic connection lost')});
 let state;
 try{
  state=await access.forOwner(owner).runDateConversion(f.locked.requestId,f.draft.snapshotFingerprint);
  assert.equal(state.status,'date_conversion_unknown_outcome');
  assert.ok(state.receipt);assert.equal(attempts,1);
 }finally{access.close()}
 const before=contents(f.directory);
 f.setTime('2027-07-01T13:00:00Z');
 const recovery=f.read();
 try{
  assert.deepEqual(await recovery.forOwner(owner).runDateConversion(f.locked.requestId,f.draft.snapshotFingerprint),state);
 }finally{recovery.close()}
 assert.equal(attempts,1);assert.equal(f.calls(),1);
 assert.deepEqual(contents(f.directory),before);
});
