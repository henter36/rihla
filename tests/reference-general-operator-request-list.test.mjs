import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';

const owner='request-list-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const form={destination:'PRIVATE DESTINATION',startDate:'2027-06-01',endDate:'2027-06-03',
 travelers:{adults:2,children:0},planning:{zone:'Europe/Madrid'}};
const contents=dir=>Object.fromEntries(readdirSync(dir).filter(n=>!n.endsWith('-shm')).sort((a,b)=>a.localeCompare(b)).map(name=>[name,readFileSync(join(dir,name))]));

test('operator request list isolates a healthy saved trip from another missing archive after restart',async t=>{
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'native-request-list-')));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const network=t.mock.method(globalThis,'fetch',()=>{throw new Error('network forbidden')});
 const now=Date.now(),grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:directory,ownerId:owner,
  decisionRef:'synthetic-only',model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:2,
  perRequestMicros:10000000,totalMicros:20000000,inputTokenAllowance:500000,timeoutMs:900000,
  requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let calls=0;
 const access=openGeneralOperatorAccess(directory,{testOnly:true,model,grant,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{calls++;return syntheticTravelerAnswerTransport(body,callbacks)}});
 const api=access.forOwner(owner);
 async function run(destination){
  const {requestId}=api.createSession(),value={...form,destination,requestId},preview=api.preview(value);
  api.finalize(value,preview.binding);
  const state=await api.run(requestId,preview.binding);
  assert.equal(state.status,'completed');
  return {requestId,state};
 }
 let healthy,broken,alias,empty,foreign;
 try{
  healthy=await run('PRIVATE HEALTHY');
  broken=await run('PRIVATE BROKEN');
  for(const item of [healthy,broken]){
   const written=api.trips.save(item.requestId,item.state.binding,'draft');
   item.trip=api.trips.get(written.trip.id);
  }
  alias=await run('PRIVATE HEALTHY');
  assert.equal(alias.state.requestId,healthy.requestId);
  empty=api.createSession().requestId;
  foreign=access.forOwner('foreign-owner').createSession().requestId;
  assert.equal(api.trips.list().length,2);
  assert.equal(calls,2);
 }finally{access.close()}
 rmSync(join(directory,'general-operator-response-'+broken.state.receipt.scope+'-'+broken.state.receipt.receiptId+'.json'));
 const before=contents(directory);
 const reopened=openGeneralOperatorAccess(directory,{testOnly:true,model,reopen:true,recoveryOnly:true,travelerAnswer:true,env:{}});
 try{
  const read=reopened.forOwner(owner);
  assert.throws(()=>read.trips.list(),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.deepEqual(read.trips.get(healthy.trip.id),healthy.trip);
  assert.deepEqual(read.trips.listForRequest(healthy.requestId),[healthy.trip]);
  assert.deepEqual(read.trips.listForRequest(alias.requestId),[healthy.trip]);
  assert.deepEqual(read.trips.listForRequest(empty),[]);
  for(const id of [foreign,randomUUID()]){
   assert.throws(()=>read.trips.listForRequest(id),{code:'GENERAL_OPERATOR_NOT_FOUND'});
  }
  assert.throws(()=>read.trips.listForRequest(broken.requestId),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
  assert.throws(()=>read.trips.get(broken.trip.id),{code:'GENERAL_TRIP_REVIEW_REQUIRED'});
 }finally{reopened.close()}
 assert.deepEqual(contents(directory),before);
 assert.equal(calls,2);
 assert.equal(network.mock.callCount(),0);
});
