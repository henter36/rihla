import test from 'node:test';
import assert from 'node:assert/strict';
import {checkPlaceId} from '../server/place-id-check.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const env={GOOGLE_MAPS_API_KEY:'synthetic-key',RIHLA_PLACES_DAILY_LIMIT:'2'};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
test('ID-only lookup accepts only exact success or structured single-place NOT_FOUND',async()=>{
 const requests=[];
 const fetcher=async(url,options)=>{requests.push({url,options});return response({id:'test-id',displayName:{text:'must-not-return'}})};
 assert.deepEqual(await checkPlaceId('test-id',{env,fetcher}),{status:'valid'});
 assert.equal(requests[0].url,'https://places.googleapis.com/v1/places/test-id');
 assert.equal(requests[0].options.method,'GET');
 assert.equal(requests[0].options.headers['X-Goog-FieldMask'],'id');
 assert.equal(requests[0].options.redirect,'error');
 const notFound=async()=>response({error:{code:404,status:'NOT_FOUND',message:'provider private error'}},404);
 assert.deepEqual(await checkPlaceId('test-id',{env,fetcher:notFound}),{status:'not_found'});
});
test('ambiguous, unauthorized, quota, invalid and malformed responses never prove obsolescence',async()=>{
 const cases=[
  [{error:{status:'NOT_FOUND'}},404],
  [{error:{code:404,status:'PERMISSION_DENIED'}},404],
  [{error:{code:400,status:'INVALID_ARGUMENT'}},400],
  [{error:{code:403,status:'PERMISSION_DENIED'}},403],
  [{error:{code:429,status:'RESOURCE_EXHAUSTED'}},429],
  [{error:{code:500,status:'INTERNAL'}},500],
  [{id:'different-id'},200],
  [{},200]
 ];
 for(const [body,status] of cases){
  await assert.rejects(checkPlaceId('test-id',{env,fetcher:async()=>response(body,status)}),{code:'PROVIDER_ERROR'});
 }
 await assert.rejects(checkPlaceId('test-id',{env,fetcher:async()=>new Response('invalid',{status:404})}),{code:'PROVIDER_ERROR'});
 await assert.rejects(checkPlaceId('test-id',{env,fetcher:async()=>{throw Error('network')}}),{code:'PROVIDER_UNAVAILABLE'});
 await assert.rejects(checkPlaceId('../other',{env,fetcher:async()=>{throw Error('unexpected')}}),{code:'BAD_INPUT'});
});
test('ID diagnostics share the Places daily attempt cap with Text Search',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-id-quota-')),ledger=openUsageLedger(join(dir,'usage.sqlite'));
 t.after(()=>{ledger.close();rmSync(dir,{recursive:true,force:true})});
 const clock=()=>Date.parse('2027-01-01T08:00:00Z');
 ledger.reserve('places','text_search',2,clock());
 let calls=0;
 const fetcher=async()=>{calls++;return response({error:{code:404,status:'NOT_FOUND'}},404)};
 assert.deepEqual(await checkPlaceId('test-id',{env,fetcher,ledger,clock}),{status:'not_found'});
 await assert.rejects(checkPlaceId('second-id',{env,fetcher,ledger,clock}),{code:'PROVIDER_DAILY_LIMIT_REACHED'});
 assert.equal(calls,1);
});
