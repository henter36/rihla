import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {createWishlistPlaceDetailsReader} from '../server/wishlist-place-details.mjs';
import {openUsageLedger} from '../server/provider-usage.mjs';
import {openOperations,traceContext} from '../server/operations.mjs';

const now=Date.parse('2026-12-18T12:00:00Z');
const place='SYNTH_ID_1';
const providerRaw={id:place,displayName:{text:'اسم تجريبي'},formattedAddress:'عنوان تجريبي',
 attributions:[{provider:'Source Provider',providerUri:'https://example.org/license'}],
 location:{latitude:1,longitude:2},reviews:[{text:'unrequested private data'}]};
const scope={tripId:'trip-A',wishlistItemId:'wish-A',tripRevision:3,wishlistRevision:4};

function fixture(t,{authorize,settle,transport,limit='2'}={}){
 const folder=mkdtempSync(join(tmpdir(),'rihla-place-details-'));
 const path=join(folder,'usage.sqlite');
 const ledger=openUsageLedger(path),observer=openOperations(join(folder,'ops.sqlite'));
 t.after(()=>{ledger.close();observer.close();rmSync(folder,{recursive:true,force:true})});
 const trip={id:scope.tripId,revision:scope.tripRevision};
 const list={tripId:trip.id,revision:scope.wishlistRevision,items:[{id:scope.wishlistItemId,note:'private wish note'}]};
 let saved=place;
 const calls=[],grants=[],settlements=[];
 const store={get:id=>id===trip.id?trip:null,readWishlist:id=>id===trip.id?list:null,
  readWishlistPlaceId:(tid,iid)=>tid===trip.id&&iid===scope.wishlistItemId?saved:null};
 const policy={
  async authorizeAndReserve(request){
   grants.push(request);
   const g={runId:'run-'+grants.length,binding:request.binding,displayAuthorized:true,budgetReserved:true};
   return authorize?authorize(g,{trip,list}):g;
  },
  async settle(record){settlements.push(record);return settle?settle(record):true}
 };
 const env={GOOGLE_MAPS_API_KEY:'synthetic-key',RIHLA_PLACES_DAILY_LIMIT:limit};
 const options={enabled:true,store,policy,env,ledger,clock:()=>now,fetcher:async(url,opts)=>{
  calls.push({url,method:opts.method,headers:opts.headers,redirect:opts.redirect,cache:opts.cache,body:opts.body});
  return transport?transport({trip,list}):{ok:true,json:async()=>providerRaw};
 }};
 const read=createWishlistPlaceDetailsReader(options);
 const run=(input=scope,config)=>traceContext(observer,randomUUID(),()=>read(input,config));
 const usage=()=>ledger.status(env,now).providers.find(x=>x.provider==='places');
 return {options,run,path,usage,observer,calls,grants,settlements,trip,list,setPlace:x=>{saved=x}};
}

test('reads only a saved place ID, returns transient attributed details, meters the distinct operation',async t=>{
 const f=fixture(t);
 const result=await f.run({...scope,placeId:'client-spoof',query:'client-query'});
 assert.deepEqual(result,{name:'اسم تجريبي',address:'عنوان تجريبي',retrievedAt:'2026-12-18T12:00:00.000Z',
  attribution:{provider:'google_places',label:'Google Maps',thirdParty:[{provider:'Source Provider',uri:'https://example.org/license'}]}});
 assert.deepEqual(f.calls,[{url:'https://places.googleapis.com/v1/places/SYNTH_ID_1?languageCode=ar',method:'GET',
  headers:{'X-Goog-Api-Key':'synthetic-key','X-Goog-FieldMask':'id,displayName,formattedAddress,attributions'},redirect:'error',cache:'no-store',body:undefined}]);
 assert.equal(f.usage().attempts,1);
 assert.equal(f.usage().operations[0].operation,'place_details');
 assert.deepEqual(f.settlements,[{runId:'run-1',outcome:'response'}]);
 assert.equal(f.observer.summary().metrics[0].operation,'provider_places_place_details');
 assert.equal(f.grants[0].binding.placeId,place);
 assert.equal(f.grants[0].binding.operation,'place_details');
 assert.deepEqual(f.list.items,[{id:scope.wishlistItemId,note:'private wish note'}]);
 const db=new DatabaseSync(f.path);
 try{
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM in_flight_requests').get().n,0);
  const rows=db.prepare('SELECT * FROM usage_events').all();
  const stored=JSON.stringify(rows);
  for(const forbidden of [place,scope.tripId,scope.wishlistItemId,providerRaw.displayName.text,providerRaw.formattedAddress,'synthetic-key']){
   assert.equal(stored.includes(forbidden),false);
   assert.equal(readFileSync(f.path).includes(Buffer.from(forbidden)),false);
  }
 }finally{db.close()}
});

test('no default capability, missing policy or ledger, or disabled quota',t=>{
 const f=fixture(t);
 for(const patch of [{enabled:false},{ledger:null},{policy:null},{store:{}},{env:{}},{env:{...f.options.env,RIHLA_PLACES_DAILY_LIMIT:'0'}}]){
  assert.throws(()=>createWishlistPlaceDetailsReader({...f.options,...patch}),{code:'WISHLIST_PLACE_DETAILS_DISABLED'});
 }
});

test('foreign trips and items, stale versions, and no selected ID never authorize or call the provider',async t=>{
 const f=fixture(t);
 for(const patch of [{tripId:'foreign'},{wishlistItemId:'foreign'},{tripRevision:2},{wishlistRevision:3},{tripRevision:1.5}]){
  assert.equal(await f.run({...scope,...patch}),null);
 }
 f.setPlace(null);
 assert.equal(await f.run(),null);
 f.setPlace('../outside');
 assert.equal(await f.run(),null);
 assert.equal(f.grants.length,0);
 assert.equal(f.calls.length,0);
});

test('lookup without explicit display rights or reservation does not send the ID',async t=>{
 for(const patch of [{displayAuthorized:false},{budgetReserved:false},{binding:{...scope}}]){
  const f=fixture(t,{authorize:g=>({...g,...patch})});
  assert.equal(await f.run(),null);
  assert.equal(f.usage().attempts,0);
  assert.equal(f.calls.length,0);
 }
});

test('a returned grant cannot be replayed against a second lookup nonce',async t=>{
 let cached;
 const f=fixture(t,{authorize:g=>cached??(cached=g)});
 assert.ok(await f.run());
 assert.equal(await f.run(),null);
 assert.notEqual(f.grants[0].binding.nonce,f.grants[1].binding.nonce);
 assert.equal(f.calls.length,1);
});

test('changed list during authorization does not dispatch and settles the reservation',async t=>{
 const f=fixture(t,{authorize:(g,{list})=>{list.revision++;return g}});
 assert.equal(await f.run(),null);
 assert.equal(f.calls.length,0);
 assert.equal(f.usage().attempts,0);
 assert.deepEqual(f.settlements,[{runId:'run-1',outcome:'failed'}]);
});

test('a wish removed or rematched during provider transport does not display earlier facts',async t=>{
 const f=fixture(t,{transport:({list})=>{list.items=[];return {ok:true,json:async()=>providerRaw}}});
 assert.equal(await f.run(),null);
 assert.equal(f.usage().attempts,1);
 assert.deepEqual(f.settlements,[{runId:'run-1',outcome:'response'}]);
});

test('changed identity during settlement is rechecked even when revision is unchanged',async t=>{
 const f=fixture(t,{settle:()=>{f.setPlace('OTHER_ID');return true}});
 assert.equal(await f.run(),null);
 assert.equal(f.calls.length,1);
});

test('provider failures, wrong identity and malformed attribution return unavailable; no retry or deletion',async t=>{
 const replies=[
  ()=>{throw new Error('private server error')},
  ()=>({ok:false,status:404,json:async()=>({error:'raw error'})}),
  ()=>({ok:true,json:async()=>({...providerRaw,id:'different'})}),
  ()=>({ok:true,json:async()=>({...providerRaw,attributions:[{}]})}),
  ()=>({ok:true,json:async()=>({...providerRaw,displayName:{text:' '}})}),
 ];
 for(const transport of replies){
  const f=fixture(t,{transport});
  assert.equal(await f.run(),null);
  assert.equal(f.calls.length,1);
  assert.equal(f.usage().attempts,1);
  assert.equal(f.usage().reportedUsage[0].failed,1);
  assert.deepEqual(f.settlements,[{runId:'run-1',outcome:'failed'}]);
  assert.equal(f.list.items.length,1);
 }
});

test('missing optional address and attribution list are supported and unsafe attribution links never returned',async t=>{
 const unsafe=['http://source.example','mailto:source@example.test','data:text/plain,embedded',
  'https://user:secret@source.example','//source.example','not a URL'];
 const f=fixture(t,{transport:()=>({ok:true,json:async()=>({id:place,displayName:{text:'اسم'},
  attributions:unsafe.map(providerUri=>({provider:'Source',providerUri}))})})});
 const details=await f.run();
 assert.equal(details.address,null);
 assert.deepEqual(details.attribution.thirdParty,unsafe.map(()=>({provider:'Source',uri:null})));
});

test('read twice calls the provider twice without a cache; shared cap blocks the next read',async t=>{
 const f=fixture(t,{limit:'2'});
 assert.ok(await f.run());
 assert.ok(await f.run());
 assert.equal(await f.run(),null);
 assert.equal(f.calls.length,2);
 assert.equal(f.usage().attempts,2);
 assert.deepEqual(f.settlements.map(x=>x.outcome),['response','response','failed']);
});

test('settlement failure does not return details and cancellation before reserve performs no work',async t=>{
 const f=fixture(t,{settle:()=>false});
 const controller=new AbortController();
 controller.abort();
 assert.equal(await f.run(scope,{signal:controller.signal}),null);
 assert.equal(f.grants.length,0);
 await assert.rejects(f.run(),{code:'WISHLIST_PLACE_DETAILS_SETTLEMENT_REQUIRED'});
 assert.equal(f.calls.length,1);
});
