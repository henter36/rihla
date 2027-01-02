import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openPublicIndex} from '../server/public-index.mjs';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';

const now=Date.now(),observedAt=new Date(now).toISOString(),owner='fixture-owner',model='synthetic-only';
const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
const policy={version:1,policies:[{id:'public',host:'museum.example.org',pathPrefix:'/places',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic rights',approvedUntil:new Date(now+86400000*30).toISOString().replace(/\.\d{3}Z$/,'Z'),venueDays:30,sessionDays:2,allowSearchHints:true}]};
const form={destination:'Madrid',destinationCountry:'Spain',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'},
 fixedAppointments:[{date:'2027-05-04',title:'PRIVATE APPOINTMENT',place:'Private Museum',start:600,duration:60}]};
function source(key,name,address){
 const url='https://museum.example.org/places/'+key;
 const evidence={claim:'PRIVATE QUOTE',basis:'published',url,excerpt:'PRIVATE EXCERPT',observedAt};
 return {place:{name,address,city:'Madrid',country:'Spain',evidence:[evidence]},
  page:{policyId:'public',page:{url,format:'html',retrievedAt:observedAt,html:'<script type="application/ld+json">'+JSON.stringify({
   '@context':'https://schema.org','@type':'Museum','@id':url+'#venue',url,name,address:{'@type':'PostalAddress',addressLocality:'Madrid',addressCountry:'Spain',streetAddress:address}})+'</script>'}}};
}
const museum=source('museum','Public Museum','1 Public Road'),privateMuseum=source('private','Private Museum','2 Private Road'),
 unsupported=source('unsupported','Citation Only','3 Public Road'),unrelated=source('unrelated','Unrelated Museum','4 Public Road');
function response(body){
 const raw=syntheticTravelerAnswer(body),answer=JSON.parse(raw.output[0].content[0].text),day=answer.days[0];
 for(const entry of day.schedule)entry.place=entry.title==='PRIVATE APPOINTMENT'?privateMuseum.place:museum.place;
 day.optionalIdeas.push({...structuredClone(day.schedule[0]),title:'Citation only',place:unsupported.place,start:null,end:null});
 raw.output[0].content[0].text=JSON.stringify(answer);return raw;
}
const rows=index=>index.modelPlaceKnowledge({destination:'Madrid'}).observations;
function setup(t){
 const dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-intake-'))),file=join(dir,'index.sqlite');
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',model,
  approvedAt:now-10000,expiresAt:now+3600000,maxRequests:5,perRequestMicros:10000000,totalMicros:50000000,inputTokenAllowance:500000,
  timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let index,access,clock=now;
 function open(testTransport,reopen=false,override){
  index=openPublicIndex(file,policy,{clock:()=>clock});
  access=openGeneralOperatorAccess(dir,{testOnly:true,travelerAnswer:true,libraryIndex:override?.(index)??index,model,grant,reopen,
   env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},clock:()=>clock,testTransport});
  return access.forOwner(owner);
 }
 function close(){access?.close();access=null;index?.close();index=null}
 t.after(()=>{close();rmSync(dir,{recursive:true,force:true})});
 return {dir,open,close,advance:ms=>clock+=ms,get index(){return index}};
}
function lock(api,input=form){
 const requestId=api.createSession().requestId,request={...input,requestId};
 return api.finalize(request,api.preview(request).binding);
}
function collect(callbacks,pages){
 // Trusted test transport only: independent pages already received.
 callbacks.onPublicSourcePages?.({policy,now,pages});
}
test('completed archived native response adds independent public observations for the next request, never private location or cited-only evidence',async t=>{
 const h=setup(t);let calls=0,original,receipt,firstBytes,firstBody,saved,wireReceipt;
 const api=h.open(async(body,callbacks)=>{
  calls++;firstBody=structuredClone(body);wireReceipt=structuredClone(callbacks.receipt);
  assert.equal(JSON.parse(body.input).libraryKnowledge,undefined);
  const raw=response(body);firstBytes=Buffer.from(JSON.stringify(raw,null,2));
  collect(callbacks,[museum.page,privateMuseum.page,unrelated.page]);
  assert.equal(rows(h.index).length,0);
  callbacks.onRawResponse(firstBytes,{httpStatus:200,providerRequestId:null});
  assert.equal(rows(h.index).length,0);
  callbacks.onResponse(raw);
  // The archived response and durable result are established before intake.
  assert.equal(rows(h.index).length,0);
  original=structuredClone(raw);return raw;
 });
 const first=lock(api),completed=await api.run(first.requestId,first.binding);
 assert.equal(completed.status,'completed');receipt=completed.receipt.receiptId;
 assert.deepEqual(rows(h.index).map(row=>row.name),['Public Museum']);
 assert.doesNotMatch(JSON.stringify(rows(h.index)),/PRIVATE|Private Museum|Citation Only|Unrelated Museum|2027-05-04/);
 saved=api.trips.save(first.requestId,completed.binding,'draft').trip;
 const apiOverview=api.trips.get(saved.id).view.overview;
 assert.deepEqual(api.result(first.requestId).response,original);
 const archive=openGeneralOperatorArchive(h.dir).read(wireReceipt);
 assert.deepEqual(archive.bytes,firstBytes);
 assert.deepEqual((await api.run(first.requestId,completed.binding)).result.response,original);
 assert.equal(calls,1);h.close();
 const second=h.open(async(body,callbacks)=>{
  calls++;assert.notDeepEqual(body,firstBody);
  const hints=JSON.parse(body.input).libraryKnowledge;
  assert.deepEqual(hints.observations.map(row=>row.name),['Public Museum']);
  assert.ok(hints.observations.every(row=>row.recheckRequired));
  const raw=response(body);callbacks.onRawResponse(Buffer.from(JSON.stringify(raw)),{httpStatus:200,providerRequestId:null});
  return raw;
 },true);
 assert.equal(second.recover(first.requestId).receipt.receiptId,receipt);
 assert.equal(second.trips.get(saved.id).view.overview,apiOverview);
 assert.deepEqual((await second.run(first.requestId,completed.binding)).result.response,original);
 const next=lock(second,{...form,startDate:'2027-05-06',endDate:'2027-05-07',fixedAppointments:[]});
 assert.equal((await second.run(next.requestId,next.binding)).status,'completed');
 assert.equal(calls,2);assert.equal(rows(h.index).length,1);
});

test('a second independent request reads the existing observation then refreshes it from a newer public page',async t=>{
 const h=setup(t);let calls=0,firstReceipt,secondReceipt,firstBytes,secondBytes;
 const freshAt=new Date(now+1000).toISOString();
 const api=h.open(async(body,callbacks)=>{
  calls++;
  const hints=JSON.parse(body.input).libraryKnowledge;
  assert.equal(hints,undefined);
  const raw=response(body);firstBytes=Buffer.from(JSON.stringify(raw,null,2));
  firstReceipt=structuredClone(callbacks.receipt);
  collect(callbacks,[museum.page]);
  callbacks.onRawResponse(firstBytes,{httpStatus:200,providerRequestId:null});return raw;
 });
 const first=lock(api),done=await api.run(first.requestId,first.binding);
 assert.equal(done.status,'completed');
 const saved=api.trips.save(first.requestId,done.binding,'draft').trip;
 const [before]=rows(h.index);
 assert.equal(before.checkedAt,observedAt);
 h.close();h.advance(1000);
 const second=h.open(async(body,callbacks)=>{
  calls++;
  const hints=JSON.parse(body.input).libraryKnowledge;
  const {identityBasis,branchIdentityVerified,...expected}=before;
  assert.deepEqual(hints.observations,[expected]);
  const raw=response(body);secondBytes=Buffer.from(JSON.stringify(raw,null,2));
  secondReceipt=structuredClone(callbacks.receipt);
  const page=structuredClone(museum.page);page.page.retrievedAt=freshAt;
  callbacks.onPublicSourcePages({policy,now:now+1000,pages:[page]});
  callbacks.onRawResponse(secondBytes,{httpStatus:200,providerRequestId:null});return raw;
 },true);
 const next=lock(second,{...form,startDate:'2027-05-06',endDate:'2027-05-07',fixedAppointments:[]});
 const completed=await second.run(next.requestId,next.binding);
 assert.equal(completed.status,'completed');
 assert.equal(calls,2);
 assert.deepEqual(rows(h.index),[{...before,checkedAt:freshAt}]); // authorization already caps expiry
 const secondSaved=second.trips.save(next.requestId,completed.binding,'draft').trip;
 assert.notEqual(secondSaved.id,saved.id);
 assert.equal(second.trips.get(saved.id).id,saved.id);
 assert.equal(second.trips.get(secondSaved.id).id,secondSaved.id);
 assert.deepEqual(openGeneralOperatorArchive(h.dir).read(firstReceipt).bytes,firstBytes);
 assert.deepEqual(openGeneralOperatorArchive(h.dir).read(secondReceipt).bytes,secondBytes);
 assert.equal((await second.run(next.requestId,completed.binding)).receipt.receiptId,completed.receipt.receiptId);
 assert.equal(calls,2);
 assert.doesNotMatch(JSON.stringify(rows(h.index)),/PRIVATE|2027-05-04|2027-05-06/);
});

test('missing independent pages or catalog write failure does not fail or retry the journey',async t=>{
 const h=setup(t);let calls=0,writes=0;
 const transport=async(body,callbacks)=>{
  calls++;const raw=response(body);
  if(calls===2)collect(callbacks,[museum.page]);
  callbacks.onRawResponse(Buffer.from(JSON.stringify(raw)),{httpStatus:200,providerRequestId:null});return raw;
 };
 const api=h.open(transport,false,index=>({modelPlaceKnowledge:input=>index.modelPlaceKnowledge(input),
  ingestTrustedPublicVenueObservations(){writes++;throw new Error('synthetic library outage')}}));
 const first=lock(api),one=await api.run(first.requestId,first.binding);
 assert.equal(one.status,'completed');assert.equal(writes,0);
 assert.ok(api.trips.save(first.requestId,one.binding,'draft').trip.id);
 const second=lock(api,{...form,startDate:'2027-05-06',endDate:'2027-05-07',fixedAppointments:[]}),two=await api.run(second.requestId,second.binding);
 assert.equal(two.status,'completed');assert.equal(writes,1);
 assert.equal(two.diagnostic.billingReviewRequired,false);
 assert.ok(api.trips.save(second.requestId,two.binding,'draft').trip.id);
 assert.equal((await api.run(second.requestId,two.binding)).receipt.receiptId,two.receipt.receiptId);
 assert.equal(calls,2);assert.equal(writes,1);assert.equal(rows(h.index).length,0);
});

test('archive-only recovery after interruption does not ingest a result that never completed the durable write',async t=>{
 const h=setup(t);let calls=0,original;
 const api=h.open(async(body,callbacks)=>{
  calls++;collect(callbacks,[museum.page]);original=response(body);
  callbacks.onRawResponse(Buffer.from(JSON.stringify(original,null,2)),{httpStatus:200,providerRequestId:null});
  throw new Error('synthetic interruption before result write');
 });
 const first=lock(api),outcome=await api.run(first.requestId,first.binding);
 assert.equal(outcome.status,'completed');assert.equal(outcome.diagnostic.billingReviewRequired,true);
 assert.deepEqual(outcome.result.response,original);assert.equal(rows(h.index).length,0);
 h.close();
 const restarted=h.open(async()=>assert.fail('recovery must not dispatch'),true);
 assert.deepEqual((await restarted.run(first.requestId,outcome.binding)).result.response,original);
 assert.equal(restarted.recover(first.requestId).receipt.receiptId,outcome.receipt.receiptId);
 assert.equal(rows(h.index).length,0);assert.equal(calls,1);
});
