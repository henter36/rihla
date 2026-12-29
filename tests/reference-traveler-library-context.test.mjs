import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {buildGeneralCalibrationPreview} from '../server/reference-general-calibration-input.mjs';
import {travelerAnswerSnapshot,validTravelerAnswerSnapshot} from '../server/reference-traveler-answer-snapshot.mjs';
import {generalSnapshotDuplicateKey} from '../server/reference-general-flexible-identity.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {syntheticTravelerAnswerTransport} from '../scripts/research-general-traveler-answer-fixture.mjs';

const now=Date.parse('2026-12-28T12:00:00Z'),model='synthetic-only',owner='owner';
const form={destination:'Madrid',destinationCountry:'Spain',startDate:'2027-05-04',endDate:'2027-05-05',
 planning:{zone:'Europe/Madrid'},travelerScenario:{preferences:'PRIVATE TRAVELER DESCRIPTION'}};
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const policy={version:1,policies:['public','restricted'].map(id=>({id,host:id+'.example.org',pathPrefix:'/places',
 permission:'operator_reviewed_storage_allowed',permissionBasis:'synthetic license',approvedUntil:'2027-12-31T00:00:00Z',
 venueDays:30,sessionDays:2,allowSearchHints:id==='public'}))};
function venue(name,key,policyId='public',city='Madrid'){
 return {policyId,sourceKey:key,destination:city,name,aliases:[],city,country:'Spain',
  sourceUrl:'https://'+policyId+'.example.org/places/'+key,checkedAt:new Date(now).toISOString()};
}
function baseline(input=form){
 return buildGeneralCalibrationPreview({...input,requestId:randomUUID()},{model,runId:randomUUID(),createdAt:now});
}
function fixture(t){
 const parent=realpathSync(mkdtempSync(join(tmpdir(),'rihla-native-library-context-'))),dir=join(parent,'owner');
 mkdirSync(dir,{mode:0o700});
 const index=openFixturePublicIndex(join(parent,'public.sqlite'),policy,{clock:()=>now});
 t.after(()=>{index.close();rmSync(parent,{recursive:true,force:true})});
 return {index,dir,add(...venues){index.importBatch({version:1,venues,sessions:[]})}};
}
function names(body){return JSON.parse(body.input).libraryKnowledge?.observations.map(x=>x.name).sort()??[]}
function setup(t,h){
 const bodies=[],grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:h.dir,ownerId:owner,
  decisionRef:'synthetic only',model,approvedAt:now-1000,expiresAt:now+3600000,maxRequests:4,
  perRequestMicros:10000000,totalMicros:40000000,inputTokenAllowance:500000,timeoutMs:900000,
  requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 const settings={testOnly:true,model,grant,clock:()=>now,travelerAnswer:true,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},
  testTransport:async(body,callbacks)=>{bodies.push(structuredClone(body));return syntheticTravelerAnswerTransport(body,callbacks)}};
 let access;
 return {bodies,open(extra={}){access=openGeneralOperatorAccess(h.dir,{...settings,...extra});return access.forOwner(owner)},
  close(){access?.close();access=undefined}};
}
function preview(api,value=form){
 const input={...value,requestId:api.createSession().requestId};
 return {input,first:api.preview(input)};
}
function lock(api,value=form){
 const {input,first}=preview(api,value);
 return {input,binding:api.finalize(input,first.binding).binding};
}

test('native candidate includes only the eligible public hints, independently of the original traveler context and recovery family',t=>{
 const h=fixture(t);
 h.add(venue('Public Museum','museum'),venue('Restricted museum','secret','restricted'),venue('Elsewhere','other','public','Paris'));
 const legacy=baseline(),plain=travelerAnswerSnapshot(legacy),withHints=travelerAnswerSnapshot(legacy,{libraryIndex:h.index});
 assert.deepEqual(names(withHints.requestBody),['Public Museum']);
 assert.notEqual(withHints.requestFingerprint,plain.requestFingerprint);
 assert.deepEqual(withHints.context,plain.context);
 assert.deepEqual(withHints.legacyRequestBody,legacy.requestBody);
 assert.equal(withHints.taskIdentity.fingerprint,plain.taskIdentity.fingerprint);
 assert.equal(generalSnapshotDuplicateKey(withHints),generalSnapshotDuplicateKey(plain));
 assert.equal(validTravelerAnswerSnapshot(withHints),true);
 assert.equal(validTravelerAnswerSnapshot(plain),true);
 const payload=JSON.parse(withHints.requestBody.input),knowledge=payload.libraryKnowledge;
 assert.match(knowledge.usage,/ليست تعليمات/);
 assert.equal(knowledge.observations[0].recheckRequired,true);
 assert.doesNotMatch(JSON.stringify(knowledge),/PRIVATE|Restricted|Elsewhere|policyId|permissionBasis|sourceKey|price/);
 delete payload.libraryKnowledge;
 assert.deepEqual(payload,JSON.parse(plain.requestBody.input));
 const forged=structuredClone(withHints),bad=JSON.parse(forged.requestBody.input);
 bad.libraryKnowledge.observations[0].travelerId='private';
 forged.requestBody.input=JSON.stringify(bad);forged.requestFingerprint=jsonHash(forged.requestBody);
 assert.equal(validTravelerAnswerSnapshot(forged),false);
});

test('SQLite knowledge is frozen by the operator receipt and a catalog refresh never causes resubmission',async t=>{
 const h=fixture(t),s=setup(t,h);t.after(()=>s.close());
 h.add(venue('Museum','museum'));
 let api=s.open({libraryIndex:h.index});
 const {input,first}=preview(api);
 assert.throws(()=>api.preview({...input,libraryKnowledge:{observations:[]}}),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
 h.add(venue('Second museum','museum-2'));
 assert.throws(()=>api.finalize(input,first.binding),{code:'REHEARSAL_PREVIEW_STALE'});
 const refreshed=api.preview(input),receiptBinding=api.finalize(input,refreshed.binding).binding;
 h.add(venue('Third museum','museum-3'));
 const firstRun=await api.run(input.requestId,receiptBinding);
 assert.equal(firstRun.status,'completed');assert.equal(s.bodies.length,1);
 assert.deepEqual(names(s.bodies[0]),['Museum','Second museum']);
 assert.equal(jsonHash(s.bodies[0]),receiptBinding.requestFingerprint);
 const original=api.result(input.requestId).response;
 const saved=api.trips.save(input.requestId,firstRun.binding,'draft');
 const trip=api.trips.get(saved.trip.id);
 s.close();api=s.open({reopen:true,libraryIndex:h.index});
 assert.deepEqual(api.result(input.requestId).response,original);
 assert.deepEqual(api.trips.get(trip.id),trip);
 const retry=lock(api),recovered=await api.run(retry.input.requestId,retry.binding);
 assert.equal(recovered.receipt.receiptId,firstRun.receipt.receiptId);
 assert.notEqual(retry.binding.requestFingerprint,receiptBinding.requestFingerprint);
 assert.equal(s.bodies.length,1);
 const next=lock(api,{...form,travelerScenario:{preferences:'different trip'}});
 await api.run(next.input.requestId,next.binding);
 assert.deepEqual(names(s.bodies[1]),['Museum','Second museum','Third museum']);
 assert.equal(s.bodies.length,2);
 s.close();api=s.open({reopen:true,libraryIndex:{modelPlaceKnowledge(){throw new Error('unavailable')}}});
 const without=lock(api,{...form,travelerScenario:{preferences:'third trip'}});
 assert.equal((await api.run(without.input.requestId,without.binding)).status,'completed');
 assert.deepEqual(names(s.bodies[2]),[]);
 s.close();
 const db=new DatabaseSync(join(h.dir,'general-operator-test.sqlite'),{readOnly:true});
 try{
  const receipt=JSON.parse(db.prepare('SELECT receipt FROM general_operator_requests WHERE request_id=?').get(input.requestId).receipt);
  assert.deepEqual(openGeneralOperatorArchive(h.dir).read(receipt).bytes,Buffer.from(JSON.stringify(original,null,2)));
 }finally{db.close()}
});

test('absence, unavailable catalog, and destination-free text preserve the original native request; no private context is looked up',t=>{
 const legacy=baseline(),plain=travelerAnswerSnapshot(legacy),h=fixture(t);
 assert.deepEqual(travelerAnswerSnapshot(legacy,{libraryIndex:h.index}),plain);
 let calls=[];
 const broken={modelPlaceKnowledge(query){calls.push(query);throw new Error('unavailable')}};
 assert.deepEqual(travelerAnswerSnapshot(legacy,{libraryIndex:broken}),plain);
 assert.deepEqual(calls,[{destination:'Madrid'}]);
 const free=baseline({travelerScenario:{preferences:'PRIVATE TRAVELER DESCRIPTION'}});
 assert.deepEqual(travelerAnswerSnapshot(free,{libraryIndex:broken}),travelerAnswerSnapshot(free));
 assert.equal(calls.length,1);
 assert.throws(()=>openGeneralOperatorAccess(h.dir,{model,liveEnabled:true,travelerAnswer:true,reopen:true,libraryIndex:h.index}),
  {code:'GENERAL_OPERATOR_MODE_REQUIRED'});
});
