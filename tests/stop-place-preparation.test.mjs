import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStopPlaces,PREPARED_POINT_TOLERANCE_METERS} from '../server/stop-place-preparation.mjs';
import {searchPlaces} from '../server/providers.mjs';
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
test('prepared provider reads the maximum page and distinguishes another page without changing ordinary response',async()=>{
 const calls=[],env={GOOGLE_MAPS_API_KEY:'synthetic'};
 const fetcher=async(_url,opts)=>{
  calls.push({body:JSON.parse(opts.body),mask:opts.headers['X-Goog-FieldMask']});
  return {ok:true,json:async()=>({places:[{id:'p',displayName:{text:'Museum'},formattedAddress:'Madrid',location:{latitude:40,longitude:2}}],nextPageToken:'synthetic-token'})};
 };
 const ordinary=await searchPlaces({query:'Museum Madrid'},{env,fetcher});
 const internal=await searchPlaces({query:'Museum Madrid'},{env,fetcher,includeLocation:true});
 assert.equal(calls[0].body.pageSize,5);
 assert.equal(calls[1].body.pageSize,20);
 assert.ok(calls[1].mask.includes('nextPageToken'));
 assert.ok(!calls[0].mask.includes('nextPageToken'));
 assert.equal(ordinary.complete,undefined);
 assert.equal(internal.complete,false);
 assert.equal(internal.nextPageToken,undefined);
 assert.equal(calls.length,2);
});
