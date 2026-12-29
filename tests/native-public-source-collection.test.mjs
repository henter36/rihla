import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openPublicIndex,publicIndexSourcePolicy} from '../server/public-index.mjs';
import {travelerAnswerTaskDefinition} from '../server/reference-traveler-answer-definition.mjs';
import {syntheticTravelerAnswer} from '../scripts/research-general-traveler-answer-fixture.mjs';
import * as collection from '../server/native-public-source-collection.mjs';
import {randomUUID} from 'node:crypto';
import {openGeneralOperatorAccess} from '../server/reference-general-operator-access.mjs';
import {openGeneralOperatorArchive} from '../server/reference-general-operator-archive.mjs';
import {jsonHash} from '../server/reference-general-rehearsal-record.mjs';
import {collectArchivedNativePublicPlaces} from '../scripts/research-native-library-collect.mjs';

const observedAt='2026-12-28T12:00:00.000Z',now=Date.parse(observedAt);
const authority=(id,host='city.example.org',pathPrefix='/places',extra={})=>({id,host,pathPrefix,permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic public source',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints:true,...extra});
const policy={version:1,policies:[authority('publisher')]};
const {task,strategy,version,fingerprint,format}=travelerAnswerTaskDefinition();
const context={destination:'Madrid',destinationCountry:'Spain',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'},
 ownedAppointments:[{date:'2027-05-04',title:'PRIVATE EVENT',place:'Private Museum',start:600,durationMinutes:60}]};
const snapshot={taskIdentity:{task,strategy,version,fingerprint},context};
function source(name,key,{host='city.example.org',path='/places',query='',basis='published',city='Madrid',type='Museum'}={}){
 const url='https://'+host+path+'/'+key+query,address='1 '+name+' Street';
 const evidence={claim:'PRIVATE CLAIM',basis,url,excerpt:'PRIVATE EXCERPT',observedAt};
 return {name,url,place:{name,city:'Madrid',country:'Spain',address,evidence:[evidence]},
  page:{url,format:'html',retrievedAt:observedAt,html:'<script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org',
   '@type':type,'@id':url+'#venue',url,name,address:{'@type':'PostalAddress',addressLocality:city,addressCountry:'Spain',streetAddress:address}})+'</script>'}};
}
const museum=source('Public Museum','museum'),privatePlace=source('Private Museum','private'),
  citeOnly=source('Citation only','citation-only'),searchOnly=source('Search only','search-only'),
  hotel=source('Public Hotel','hotel',{type:'Hotel'}),restricted=source('Other origin','bad',{host:'unknown.example.org'}),
  query=source('Unpermitted query','query',{query:'?token=PRIVATE'}),outside=source('Outside scope','branch',{path:'/private'}),
  outage=source('Unavailable','unavailable'),wrongPage=source('Wrong page','wrong'),wrongCity=source('Wrong city','different-city',{city:'Other city'});
function response(cited,consulted){
 const raw=syntheticTravelerAnswer({model:'synthetic-only',input:JSON.stringify(context),text:{format}}),answer=JSON.parse(raw.output[0].content[0].text);
 const day=answer.days[0],entry=day.schedule[0];
 for(const place of cited)day.optionalIdeas.push({...structuredClone(entry),title:'PRIVATE LABEL',start:null,end:null,place:place.place});
 Object.assign(answer.lodging[0].options[0],{name:hotel.name,address:hotel.place.address,evidence:hotel.place.evidence});
 raw.output[0].content[0].text=JSON.stringify(answer);
 raw.output.unshift({type:'web_search_call',status:'completed',action:{type:'search',query:'PRIVATE SEARCH',sources:consulted.map(row=>({type:'url',url:row.url}))}});
 return raw;
}
function setup(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-source-collection-')),db=openPublicIndex(join(dir,'index.sqlite'),policy,{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});return db;
}
const execute=(db,raw,fetchPage,extra={})=>collection.collectTravelerAnswerPublicPlaces({snapshot,raw,policy,libraryIndex:db,fetchPage,clock:()=>now,...extra});

test('read only consulted and cited eligible places, deduplicate, keep failures isolated, and store only independently matching facts',async t=>{
 const db=setup(t),raw=response([museum,museum,privatePlace,citeOnly,restricted,query,outside,outage,wrongPage,wrongCity],
  [museum,museum,privatePlace,searchOnly,hotel,restricted,query,outside,outage,wrongPage,wrongCity]);
 const before=structuredClone(raw),calls=[],pages=new Map([museum,hotel,wrongCity].map(row=>[row.url,row.page]));
 const result=await execute(db,raw,async(url,options)=>{
  calls.push(url);assert.deepEqual([...options.hosts],['city.example.org']);assert.ok(options.timeoutMs<=12000);
  if(url===wrongPage.url)return museum.page;
  if(url===outage.url)throw new Error('unavailable');
  return pages.get(url);
 });
 assert.deepEqual(new Set(calls),new Set([museum.url,hotel.url,outage.url,wrongPage.url,wrongCity.url]));
 assert.equal(calls.length,5);assert.equal(result.providerRequests,0);
 assert.equal(result.notConsulted,1);assert.equal(result.notPermitted,3);
 assert.equal(result.sourceRequests,5);assert.equal(result.unavailable,2);
 assert.equal(result.observations,3);assert.equal(result.ingestion.inserted,2);
 assert.deepEqual(new Set(db.modelPlaceKnowledge({destination:'Madrid'}).observations.map(row=>row.name)),new Set(['Public Museum','Public Hotel']));
 assert.doesNotMatch(JSON.stringify(db.modelPlaceKnowledge({destination:'Madrid'})),/PRIVATE|Wrong city/);
 assert.doesNotMatch(JSON.stringify(result),/https:|PRIVATE|Museum/);
 assert.deepEqual(raw,before);
 const second=await execute(db,raw,async url=>pages.get(url));
 assert.equal(second.ingestion.inserted,0);assert.equal(second.ingestion.unchanged,2);
});

test('no fetch for missing tool trace, expired or ambiguous permission, corrupted answer, or exhausted existing budget',async t=>{
 const db=setup(t),raw=response([museum],[museum,hotel]),fetchPage=async()=>assert.fail('unexpected source GET');
 const notConsulted=response([museum],[]);
 notConsulted.output[0].status='incomplete';
 assert.equal((await execute(db,notConsulted,fetchPage)).sourceRequests,0);
 assert.equal((await execute(db,raw,fetchPage,{policy:{version:1,policies:[authority('expired','city.example.org','/places',{approvedUntil:observedAt})]}})).sourceRequests,0);
 assert.equal((await execute(db,raw,fetchPage,{policy:{version:1,policies:[authority('a'),authority('b')]}})).sourceRequests,0);
 assert.equal((await execute(db,{...raw,status:'incomplete'},fetchPage)).status,'not_collected');
 const limited=await execute(db,raw,fetchPage,{maxPages:0});
 assert.equal(limited.budgetSkipped,2);assert.equal(limited.sourceRequests,0);
 assert.deepEqual(db.modelPlaceKnowledge({destination:'Madrid'}).observations,[]);
});

test('preflight reuses exact source policy and canonical allowed query; overlap chooses the narrowest grant',()=>{
 const scoped={version:1,policies:[authority('root','city.example.org','/'),authority('narrow','city.example.org','/places',{pageQuery:{
  pathPrefix:'/places',params:[{name:'id',format:'positive-integer',required:true}]}})]};
 assert.equal(publicIndexSourcePolicy(null,scoped,now),null);
 assert.equal(publicIndexSourcePolicy('https://city.example.org/places/a',scoped,now),'narrow');
 assert.equal(publicIndexSourcePolicy('https://city.example.org/places/a?id=123',scoped,now),'narrow');
 for(const url of ['https://city.example.org/places/a?id=123&id=456','https://city.example.org/places/a?id=secret',
  'https://city.example.org/places/%61','https://city.example.org/places/a#x','http://city.example.org/places/a',
  'https://city.example.org.evil.example.org/places/a','https://user@city.example.org/places/a']){
  assert.equal(publicIndexSourcePolicy(url,scoped,now),null,url);
 }
});

test('a read-only owner job enriches one exact completed native archive without rewriting the claim or redispatching',async t=>{
 const db=setup(t),dir=realpathSync(mkdtempSync(join(tmpdir(),'rihla-source-archive-'))),owner='library-test',model='synthetic-only';
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const rates={inputUsdPerMillion:1,cachedUsdPerMillion:0.1,outputUsdPerMillion:2,searchUsdPerCall:0.01};
 const grant={grantId:randomUUID(),scope:'operator_test',storageDirectory:dir,ownerId:owner,decisionRef:'synthetic-only',model,
  approvedAt:now-10000,expiresAt:now+3600000,maxRequests:1,perRequestMicros:10000000,totalMicros:10000000,
  inputTokenAllowance:500000,timeoutMs:900000,requestFingerprints:null,ratesFingerprint:jsonHash(rates)};
 let receipt,calls=0;
 const raw=response([museum],[museum,hotel]),bytes=Buffer.from(JSON.stringify(raw,null,2));
 const access=openGeneralOperatorAccess(dir,{testOnly:true,travelerAnswer:true,model,grant,clock:()=>now,
  env:{RIHLA_OPENAI_RATES_JSON:JSON.stringify({[model]:rates})},testTransport:async(_body,callbacks)=>{
   calls++;receipt=structuredClone(callbacks.receipt);callbacks.onRawResponse(bytes,{httpStatus:200,providerRequestId:null});return raw;
  }});
 let requestId,sha256;
 try{
  const api=access.forOwner(owner);
  requestId=api.createSession().requestId;
  const input={destination:'Madrid',destinationCountry:'Spain',startDate:'2027-05-04',endDate:'2027-05-05',planning:{zone:'Europe/Madrid'},
   fixedAppointments:[{date:'2027-05-04',title:'PRIVATE EVENT',place:'Private Museum',start:600,duration:60}],requestId};
  const locked=api.finalize(input,api.preview(input).binding),result=await api.run(requestId,locked.binding);
  assert.equal(result.status,'completed');assert.equal(calls,1);
  sha256=openGeneralOperatorArchive(dir).read(receipt).bodySha256;
 }finally{access.close()}
 const ledger=join(dir,'general-operator-test.sqlite'),before=readFileSync(ledger);
 const pages=new Map([museum,hotel].map(row=>[row.url,row.page]));let gets=0;
 const options={testOnly:true,libraryIndex:db,policy,clock:()=>now,fetchPage:async url=>{gets++;return pages.get(url)}};
 await assert.rejects(collectArchivedNativePublicPlaces(dir,owner,requestId,sha256,{...options,fetchPage:undefined}),/NATIVE_LIBRARY_TEST_READER_REQUIRED/);
 await assert.rejects(collectArchivedNativePublicPlaces(dir,'another-owner',requestId,sha256,options));
 await assert.rejects(collectArchivedNativePublicPlaces(dir,owner,requestId,'0'.repeat(64),options));
 assert.equal(gets,0);
 const report=await collectArchivedNativePublicPlaces(dir,owner,requestId,sha256,options);
 assert.equal(report.sourceRequests,2);assert.equal(report.ingestion.inserted,2);assert.equal(gets,2);assert.equal(calls,1);
 assert.deepEqual(openGeneralOperatorArchive(dir).read(receipt).bytes,bytes);
 assert.deepEqual(readFileSync(ledger),before);
 assert.equal(db.modelPlaceKnowledge({destination:'Madrid'}).observations.length,2);
});
