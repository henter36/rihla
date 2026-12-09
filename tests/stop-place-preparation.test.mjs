import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStopPlaces,PREPARED_POINT_TOLERANCE_METERS} from '../server/stop-place-preparation.mjs';
import {searchPlaces} from '../server/providers.mjs';
import {preparedPlaceLanguage,supportedPlaceLanguage} from '../server/place-search-language.mjs';
const station={dayId:'d1',stopId:'s',label:'Museum'};
const original={role:'activity',name:'Museum',iataCode:null,address:null,point:{latitude:40,longitude:2},source:'published_source',sourceRef:'https://example.org/museum',retention:'request_only',reviewRequired:true};
const candidate=(placeId,latitude,longitude,name='Museum',address='Madrid, Spain')=>({placeId,name,address,point:{latitude,longitude}});
async function prepare(rows,evidence=original){
 const calls=[];
 const result=await prepareStopPlaces({stations:[station],destination:'Madrid',evidence:[{...station,evidence}]},{search:async(input,opts)=>{calls.push({input,location:opts.includeLocation});return {status:'place_candidates',places:rows,complete:true}}});
 assert.equal(calls.length,1);
 assert.equal(calls[0].location,true);
 return result.stations[0];
}
test('unique exact name and corroborating published point match even without street address',async()=>{
 const result=await prepare([candidate('far',41,2),candidate('near',40.0001,2)]);
 assert.equal(result.proposedPlace.placeId,'near');
 assert.equal(result.proposedPlace.match,'matched');
 assert.equal(result.proposedPlace.point,undefined);
 assert.deepEqual(result.alternatives.map(p=>[p.placeId,p.match]),[['far','uncertain']]);
 assert.equal(PREPARED_POINT_TOLERANCE_METERS,100);
 assert.equal((await prepare([candidate('inside',40.00089,2)])).proposedPlace.match,'matched');
 assert.equal((await prepare([candidate('outside',40.00091,2)])).proposedPlace.match,'uncertain');
});
test('multiple nearby names, missing point, mismatch, and conflicting address stay uncertain',async()=>{
 const near=candidate('near',40,2),far=candidate('far',40.002,2);
 for(const rows of [[near,candidate('near2',40.0001,2)],[{...near,point:null}],[far],[{...near,name:'Different'}]]){
  assert.equal((await prepare(rows)).proposedPlace.match,'uncertain');
 }
 assert.equal((await prepare([near],{...original,address:{city:'Barcelona'}})).proposedPlace.match,'uncertain');
 assert.equal((await prepare([far],{...original,address:{streetAddress:'Madrid',postalCode:'Spain'}})).proposedPlace.match,'uncertain');
});
test('address-only source needs exact name street and postal code',async()=>{
 const rows=[candidate('correct',40,2,'Museum','10 Example St, 12345 Madrid, Spain')];
 const evidence={...original,point:null,address:{streetAddress:'10 Example St',postalCode:'12345',city:'Madrid',country:'Spain'}};
 assert.equal((await prepare(rows,evidence)).proposedPlace.match,'matched');
 assert.equal((await prepare(rows,{...evidence,address:{city:'Madrid'}})).proposedPlace.match,'uncertain');
});
test('location field is requested only by internal opt-in and not exposed on ordinary search',async()=>{
 const calls=[],fetcher=async(_url,opts)=>{calls.push(opts.headers['X-Goog-FieldMask']);return {ok:true,json:async()=>({places:[{id:'p',displayName:{text:'Museum'},formattedAddress:'Madrid',location:{latitude:40,longitude:2}}]})}};
 const env={GOOGLE_MAPS_API_KEY:'synthetic'};
 const ordinary=await searchPlaces({query:'Museum Madrid'},{env,fetcher});
 const prepared=await searchPlaces({query:'Museum Madrid'},{env,fetcher,includeLocation:true});
 assert.ok(!calls[0].includes('places.location'));
 assert.ok(calls[1].includes('places.location'));
 assert.equal(ordinary.places[0].point,undefined);
 assert.deepEqual(prepared.places[0].point,{latitude:40,longitude:2});
});

test('truncated or unclassified search cannot promote a single corroborated candidate',async()=>{
 const rows=[candidate('near',40,2)];
 for(const complete of [false,undefined]){
  const r=await prepareStopPlaces({stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]},{search:async()=>({status:'place_candidates',places:rows,complete})});
  assert.equal(r.stations[0].proposedPlace.match,'uncertain');
  assert.equal(r.stations[0].searchOutcome,'incomplete');
 }
});
test('provider failure is distinct from an empty complete search and is never retried automatically',async()=>{
 const reads=new Map();let calls=0;
 const input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 const search=async()=>{calls++;throw new Error('synthetic unknown outcome')};
 const first=await prepareStopPlaces(input,{search,reads});
 const again=await prepareStopPlaces(input,{search,reads});
 assert.equal(first.stations[0].searchOutcome,'provider_failed');
 assert.deepEqual(again.stations,first.stations);
 assert.equal(calls,1);
 assert.equal(again.providerRequests,0);
 const empty=await prepareStopPlaces(input,{search:async()=>({status:'place_candidates',places:[],complete:true})});
 assert.equal(empty.stations[0].searchOutcome,'no_matches');
 assert.equal(empty.stations[0].proposedPlace,null);
});
test('prepared provider follows continuation pages without changing ordinary response',async()=>{
 const calls=[],env={GOOGLE_MAPS_API_KEY:'synthetic'};
 const row=(id,latitude)=>({id,displayName:{text:'Museum'},formattedAddress:'Madrid',location:{latitude,longitude:2}});
 const fetcher=async(_url,opts)=>{
  const body=JSON.parse(opts.body);
  calls.push({body,mask:opts.headers['X-Goog-FieldMask']});
  return {ok:true,json:async()=>body.pageToken?{places:[row('near',40)]}:{places:[row('far',41)],nextPageToken:'synthetic-token'}};
 };
 const ordinary=await searchPlaces({query:'Museum Madrid'},{env,fetcher});
 const reads=new Map(),input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 const internal=await prepareStopPlaces(input,{env,fetcher,reads});
 assert.equal(calls[0].body.pageSize,5);
 assert.equal(calls[1].body.pageSize,20);
 assert.ok(calls[1].mask.includes('nextPageToken'));
 assert.ok(!calls[0].mask.includes('nextPageToken'));
 assert.equal(ordinary.complete,undefined);
 assert.deepEqual(calls[2].body,{...calls[1].body,pageToken:'synthetic-token'});
 assert.equal(internal.stations[0].proposedPlace.placeId,'near');
 assert.equal(internal.stations[0].proposedPlace.match,'matched');
 assert.equal(internal.providerRequests,2);
 assert.equal((await prepareStopPlaces(input,{env,fetcher,reads})).providerRequests,0);
 assert.equal(calls.length,3);
});
test('later page failure or repeated cursor leaves earlier candidates uncertain and does not retry',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 for(const fail of [true,false]){
  let calls=0;
  const reads=new Map(),fetcher=async(_url,opts)=>{
   calls++;
   if(fail&&JSON.parse(opts.body).pageToken){throw new Error('unknown second page')}
   return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}],nextPageToken:'repeat'})};
  };
  const first=await prepareStopPlaces(input,{env,fetcher,reads});
  assert.equal(first.stations[0].searchOutcome,fail?'provider_failed':'incomplete');
  assert.equal(first.stations[0].proposedPlace.match,'uncertain');
  assert.equal(first.providerRequests,2);
  assert.equal((await prepareStopPlaces(input,{env,fetcher,reads})).providerRequests,0);
  assert.equal(calls,2);
 }
});
test('provider documented sixty-result ceiling never implies exhaustive matching',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 let calls=0;
 const fetcher=async()=>{
  const page=++calls;
  return {ok:true,json:async()=>({places:Array.from({length:20},(_,i)=>({id:'place-'+page+'-'+i,displayName:{text:'Museum'},location:{latitude:page===1&&i===0?40:41,longitude:2}})),...(page<3?{nextPageToken:'page-'+page}:{})})};
 };
 const prepared=await prepareStopPlaces(input,{env,fetcher});
 assert.equal(prepared.stations[0].proposedPlace.match,'uncertain');
 assert.equal(prepared.stations[0].searchOutcome,'incomplete');
 assert.equal(prepared.providerRequests,3);
 assert.equal(calls,3);
});

test('invalid present continuation tokens cannot establish a complete match',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 for(const nextPageToken of ['',null,false,0,' ']){
  let calls=0;
  const fetcher=async()=>{calls++;return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}],nextPageToken})}};
  const prepared=await prepareStopPlaces(input,{env,fetcher});
  assert.equal(prepared.stations[0].proposedPlace.match,'uncertain');
  assert.equal(prepared.stations[0].searchOutcome,'incomplete');
  assert.equal(calls,1);
 }
});
test('identical duplicate rows do not undermine a completed search, conflicting rows do',async()=>{
 const near=candidate('near',40,2);
 assert.equal((await prepare([near,{...near}])).proposedPlace.match,'matched');
 assert.equal((await prepare([near,candidate('near',41,2)])).proposedPlace.match,'uncertain');
});
test('duplicate-only continuation page stops even when the cursor changes',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 let calls=0;
 const fetcher=async()=>{
  const page=++calls;
  return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}],nextPageToken:'page-'+page})};
 };
 const prepared=await prepareStopPlaces(input,{env,fetcher});
 assert.equal(prepared.stations[0].proposedPlace.match,'uncertain');
 assert.equal(prepared.stations[0].searchOutcome,'incomplete');
 assert.equal(prepared.providerRequests,2);
 assert.equal(calls,2);
});
test('preflight without a provider key reports zero provider requests',async()=>{
 const input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 let calls=0;
 const prepared=await prepareStopPlaces(input,{env:{},fetcher:async()=>{calls++;throw new Error('unexpected request')}});
 assert.equal(prepared.stations[0].searchOutcome,'provider_failed');
 assert.equal(prepared.providerRequests,0);
 assert.equal(calls,0);
});

test('transport counts survive wrappers and exclude locally rejected ledger reservations',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 let calls=0,reservations=0,finishes=0;
 const fetcher=async()=>{calls++;return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}],nextPageToken:'next'})}};
 const ledger={reserve(){reservations++;if(reservations===2){throw new Error('local daily quota');}return {attemptId:'first'}},finish(){finishes++}};
 const search=async(i,o)=>{
  const {providerRequests,...result}=await searchPlaces(i,{...o,ledger});
  assert.equal(providerRequests,calls);
  return result;
 };
 const result=await prepareStopPlaces(input,{env,fetcher,search});
 assert.equal(result.providerRequests,1);
 assert.equal(result.stations[0].searchOutcome,'provider_failed');
 assert.equal(result.stations[0].proposedPlace.match,'uncertain');
 assert.equal(reservations,2);assert.equal(finishes,1);assert.equal(calls,1);
 const local=await prepareStopPlaces(input,{env:{},fetcher,search});
 assert.equal(local.providerRequests,0);
 assert.equal(calls,1);
});
test('a dispatched transport failure remains an observed request',async()=>{
 const input={stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]};
 const search=(i,o)=>searchPlaces(i,o);
 const result=await prepareStopPlaces(input,{env:{GOOGLE_MAPS_API_KEY:'synthetic'},search,fetcher:async()=>{throw new Error('unknown transport result')}});
 assert.equal(result.providerRequests,1);
 assert.equal(result.stations[0].searchOutcome,'provider_failed');
});

const multilingualRegistry={languages:['es','ca'],categories:[{access:'public_review_allowed',sources:[{host:'example.org',pathPrefix:'/',language:'es'},{host:'example.org',pathPrefix:'/ca',language:'ca'}]},{access:'not_authorized',sources:[{host:'other.example.org',pathPrefix:'/',language:'ca'}]}]};
test('exact registered source path selects a supported language without guessing for other sources',()=>{
 assert.equal(preparedPlaceLanguage(multilingualRegistry,'https://example.org/ca/museum'),'ca');
 assert.equal(preparedPlaceLanguage(multilingualRegistry,'https://example.org/catalan'),'es');
 assert.equal(preparedPlaceLanguage(multilingualRegistry,'https://example.org.evil.invalid/ca/museum'),'ar');
 assert.equal(preparedPlaceLanguage(multilingualRegistry,'https://other.example.org/museum'),'ar');
 assert.equal(preparedPlaceLanguage({languages:['es-ES'],categories:[]},null),'es');
 assert.equal(preparedPlaceLanguage({languages:['zz'],categories:[]},null),'ar');
 assert.equal(supportedPlaceLanguage('zh-Hant'),'zh-TW');
 assert.equal(supportedPlaceLanguage('he'),'iw');
 assert.equal(supportedPlaceLanguage('not a locale'),null);
});
test('prepared source-language requests are distinct in the request-local journal and unchanged across pages',async()=>{
 const reads=new Map(),calls=[],env={GOOGLE_MAPS_API_KEY:'synthetic'};
 const fetcher=async(_url,opts)=>{
  const body=JSON.parse(opts.body);calls.push(body);
  return {ok:true,json:async()=>body.pageToken?{places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}]}:{places:[{id:'far',displayName:{text:'Museum'},location:{latitude:41,longitude:2}}],nextPageToken:'next'}};
 };
 const input={stations:[station,{...station,stopId:'s2'}],destination:'Madrid',evidence:[{...station,evidence:{...original,sourceRef:'https://example.org/museum'}},{...station,stopId:'s2',evidence:{...original,sourceRef:'https://example.org/ca/museum'}}]};
 const result=await prepareStopPlaces(input,{env,fetcher,reads,registry:multilingualRegistry});
 assert.deepEqual(calls.map(c=>c.languageCode),['es','es','ca','ca']);
 assert.deepEqual(calls[1],{...calls[0],pageToken:'next'});
 assert.deepEqual(calls[3],{...calls[2],pageToken:'next'});
 assert.equal(result.providerRequests,4);
 assert.ok(result.stations.every(s=>s.proposedPlace.match==='matched'));
 const callsBeforeRepeat=calls.length;
 assert.equal((await prepareStopPlaces(input,{env,fetcher,reads,registry:multilingualRegistry})).providerRequests,0);
 assert.equal(calls.length,callsBeforeRepeat);
 await searchPlaces({query:'Museum Madrid'},{env,fetcher,languageCode:'ca'});
 assert.equal(calls.at(-1).languageCode,'ar');
});
test('a preferred source language is not evidence of a translated or geographically conflicting name',async()=>{
 const result=await prepareStopPlaces({stations:[station],destination:'Madrid',evidence:[{...station,evidence:original}]},{registry:multilingualRegistry,search:async(_input,options)=>{
  assert.equal(options.languageCode,'es');
  return {status:'place_candidates',complete:true,places:[candidate('translated',40,2,'Museo'),candidate('far',41,2)]};
 }});
 assert.equal(result.stations[0].proposedPlace.match,'uncertain');
});

test('a failing optional transport observer does not suppress the actual request',async()=>{
 let calls=0;
 const result=await searchPlaces({query:'Museum Madrid'},{env:{GOOGLE_MAPS_API_KEY:'synthetic'},includeLocation:true,onTransportAttempt:()=>{throw new Error('observer failed')},fetcher:async()=>{calls++;return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}]})}}});
 assert.equal(calls,1);
 assert.equal(result.providerRequests,1);
 assert.equal(result.complete,true);
 assert.equal(result.providerFailed,false);
});

test('successful wrapped paginated search reports the actual count separately from observer',async()=>{
 const env={GOOGLE_MAPS_API_KEY:'synthetic'},calls=[];
 const fetcher=async(_url,opts)=>{
  const page=JSON.parse(opts.body);calls.push(page);
  const place={id:page.pageToken?'near':'far',displayName:{text:'Museum'},location:{latitude:page.pageToken?40:41,longitude:2}};
  return {ok:true,json:async()=>({places:[place],...(page.pageToken?{}:{nextPageToken:'next'})})};
 };
 const result=await searchPlaces({query:'Museum Madrid'},{env,fetcher,includeLocation:true});
 assert.equal(result.complete,true);
 assert.equal(result.providerRequests,2);
 assert.equal(calls.length,2);
});

test('one preparation cancellation stops subsequent distinct queries and page transport',async()=>{
 const controller=new AbortController(),calls=[];
 const input={stations:[station,{...station,stopId:'s2',label:'Another museum'}],destination:'Madrid',evidence:[{...station,evidence:original}]};
 const result=await prepareStopPlaces(input,{env:{GOOGLE_MAPS_API_KEY:'synthetic'},signal:controller.signal,fetcher:async(_url,opts)=>{
  calls.push(JSON.parse(opts.body));assert.ok(opts.signal instanceof AbortSignal);
  controller.abort();
  assert.equal(opts.signal.aborted,true);
  return {ok:true,json:async()=>({places:[{id:'near',displayName:{text:'Museum'},location:{latitude:40,longitude:2}}],nextPageToken:'next'})};
 }});
 assert.equal(calls.length,1);
 assert.equal(result.providerRequests,1);
 assert.equal(result.stations[0].searchOutcome,'provider_failed');
 assert.equal(result.stations[0].proposedPlace.match,'uncertain');
 assert.equal(result.stations[1].searchOutcome,'deadline_deferred');
 assert.equal(result.stations[1].proposedPlace,null);
});
