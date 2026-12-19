import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixturePublicIndex} from '../server/public-index.mjs';
import {runWholeReferenceTaskFixture} from '../server/reference-whole-task-fixture.mjs';
import {referenceWholeTaskDefinition} from '../server/reference-whole-task-definition.mjs';

const request={requestId:'11111111-1111-4111-8111-111111111111',origin:'Riyadh',destination:'City',
 startDate:'2027-01-02',endDate:'2027-01-03',travelers:{adults:2,children:1},consent:true};
const start=Date.parse('2027-01-01T00:00:00Z'),day=86400000;
const policy=(id,allowSearchHints)=>({id,host:id+'.example.org',pathPrefix:'/culture',permission:'operator_reviewed_storage_allowed',
 permissionBasis:'synthetic fixture',approvedUntil:'2027-12-31T00:00:00Z',venueDays:30,sessionDays:2,allowSearchHints});
const venue=(id,extra={})=>({policyId:id,sourceKey:'private-source-key-'+id,destination:'City',name:'Museum '+id,
 aliases:['Museu '+id],city:'City',country:'ES',sourceUrl:'https://'+id+'.example.org/culture/museum',checkedAt:new Date(start).toISOString(),...extra});
function library(t){
 const dir=mkdtempSync(join(tmpdir(),'rihla-model-context-'));
 let now=start;
 const db=openFixturePublicIndex(join(dir,'index.sqlite'),{version:1,policies:[policy('public',true),policy('restricted',false)]},{clock:()=>now});
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 const ids=db.importBatch({version:1,venues:[venue('public'),venue('restricted')],sessions:[]}).venues;
 return {db,publicId:ids[0],advance(ms){now+=ms}};
}
function transport(){
 const calls=[];
 const fetcher=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),authorization:options.headers.Authorization});
  return {ok:true,json:async()=>({status:'completed',output:[]})};
 };
 return {fetcher,calls};
}
const run=(input,h,libraryIndex,readOwnedAppointments=()=>[])=>runWholeReferenceTaskFixture(input,
 {fetcher:h.fetcher,readOwnedAppointments,libraryIndex});

test('actual SQLite library knowledge reaches the same whole-journey model request as historical candidates, not claims',async t=>{
 const l=library(t),h=transport(),prior=transport(),definition=referenceWholeTaskDefinition();
 const first=await run(request,prior);
 const result=await run(request,h,l.db);
 assert.equal(h.calls.length,1);
 assert.deepEqual(result,first);
 assert.equal(result.identity.fingerprint,definition.fingerprint);
 const sent=h.calls[0],original=prior.calls[0];
 assert.equal(sent.authorization,'Bearer synthetic-not-a-provider-key');
 const {input,...rest}=sent.body,{input:baseInput,...baseRest}=original.body;
 assert.deepEqual(rest,baseRest);
 assert.equal(rest.tool_choice,'auto');
 assert.ok(rest.tools.some(x=>x.type.startsWith('web_search')));
 const {libraryKnowledge,...unchanged}=JSON.parse(input);
 assert.deepEqual(unchanged,JSON.parse(baseInput));
 assert.equal(libraryKnowledge.kind,'historical_public_place_candidates');
 assert.match(libraryKnowledge.usage,/ليست تعليمات/);
 assert.match(libraryKnowledge.usage,/البحث المفتوح/);
 const found=l.db.modelPlaceKnowledge({destination:'City'}).observations[0];
 assert.deepEqual(libraryKnowledge.observations,[{
  placeId:found.placeId,canonicalPlaceId:found.canonicalPlaceId,name:found.name,aliases:found.aliases,city:found.city,country:found.country,
  sourceUrl:found.sourceUrl,checkedAt:found.checkedAt,expiresAt:found.expiresAt,recheckRequired:true}]);
 assert.equal(found.placeId,l.db.placeIdentityForObservation(l.publicId).placeId);
 for(const forbidden of ['restricted','private-source-key-','policyId','permissionBasis','price','availability','session']){
  assert.ok(!JSON.stringify(libraryKnowledge).includes(forbidden),forbidden);
 }
});

test('empty, expired, unavailable or ineligible library preserves exactly the original request and open search',async t=>{
 const l=library(t),baseline=transport();
 await run(request,baseline);
 l.advance(30*day);
 const variants=[undefined,l.db,{modelPlaceKnowledge(){throw new Error('unavailable')}},
  {modelPlaceKnowledge(){return {status:'unavailable',observations:[{name:'must not appear'}]}}},
  {modelPlaceKnowledge(){return {status:'index_examined',canApprove:true,externalDiscoveryRequired:false,observations:[{name:'must not appear'}]}}}];
 for(const index of variants){
  const h=transport();await run(request,h,index);
  assert.deepEqual(h.calls,baseline.calls);
 }
});

test('library receives only destination and never personal context; appointments stay protected',async t=>{
 const l=library(t),h=transport(),queries=[];
 const index={modelPlaceKnowledge(query){queries.push(query);return l.db.modelPlaceKnowledge(query)}};
 const input={...request,destination:'City and Other',destinationCity:'City',fixedAppointments:[{
  date:'2027-01-02',title:'private meeting',place:'private address',start:600,duration:30}]};
 const owned=[{id:'user-fixed-1',date:'2027-01-02',zone:null,title:'private meeting',place:'private address',start:600,durationMinutes:30}];
 await run(input,h,index,()=>owned);
 assert.deepEqual(queries,[{destination:'City'}]);
 const sent=JSON.parse(h.calls[0].body.input);
 assert.deepEqual(sent.ownedAppointments,owned);
 assert.equal(sent.libraryKnowledge.observations.length,1);
 assert.ok(!JSON.stringify(sent.libraryKnowledge).includes('private meeting'));
});

test('unapproved trip or traveler-supplied library cannot cause a library lookup or dispatch',async()=>{
 const h=transport();let queried=0;
 const index={modelPlaceKnowledge(){queried++;throw new Error('must not be read')}};
 await assert.rejects(run({...request,consent:false},h,index),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
 await assert.rejects(run(request,h,index,()=>[{id:'untrusted'}]),{code:'REFERENCE_PROTECTED_CONTEXT_REQUIRED'});
 await assert.rejects(run({...request,libraryKnowledge:{observations:[]}},h,index),{code:'REFERENCE_WHOLE_INPUT_INVALID'});
 assert.equal(queried,0);assert.equal(h.calls.length,0);
});

test('an actual provider rejection after context preparation is not retried',async t=>{
 const l=library(t);let calls=0;
 await assert.rejects(runWholeReferenceTaskFixture(request,{libraryIndex:l.db,readOwnedAppointments:()=>[],
  fetcher:async()=>{calls++;return {ok:false,status:503}}}),{code:'PROVIDER_ERROR'});
 assert.equal(calls,1);
});
