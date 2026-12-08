import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareStopPlaces} from '../server/stop-place-preparation.mjs';
const station=(dayId,locality='Madrid')=>({dayId,stopId:'hotel',label:'Hotel Sol',locality});
const source={source:'reservation_markup',name:'Hotel Sol',address:{streetAddress:'10 Example Street',postalCode:'12345',city:'Madrid',country:'ES'},point:{latitude:40,longitude:-3}};
const evidence={...station('d1'),evidence:source};
const provider=places=>({status:'place_candidates',places});
const correct={placeId:'correct',name:'Hotel Sol',address:'10 Example Street, 12345 Madrid, ES'};
const wrong={placeId:'wrong',name:'Hotel Sol',address:'20 Other Street, 54321 Madrid, ES'};
test('saved identities are reused only for the exact station, never just the same label',async()=>{
 const calls=[];
 const saved=[{...station('d1'),placeId:'saved'}];
 const p=await prepareStopPlaces({stations:[station('d1'),station('d2','Barcelona')],saved},{search:async input=>{calls.push(input.query);return provider([wrong])}});
 assert.equal(p.stations[0].savedPlaceId,'saved');
 assert.equal(p.stations[1].savedPlaceId,null);
 assert.equal(p.stations[1].proposedPlace.match,'uncertain');
 assert.deepEqual(calls,['Hotel Sol Barcelona']);
});
test('original address evidence outranks the first hit while preserving its original point separately',async()=>{
 const calls=[];
 const p=await prepareStopPlaces({stations:[station('d1')],evidence:[evidence]},{search:async input=>{calls.push(input.query);return provider([wrong,correct])}});
 const s=p.stations[0];
 assert.equal(s.proposedPlace.placeId,'correct');
 assert.equal(s.proposedPlace.match,'matched');
 assert.deepEqual(s.alternatives,[wrong]);
 assert.deepEqual(s.originalPlace.point,{latitude:40,longitude:-3});
 assert.equal(s.originalPlace.source,'reservation_markup');
 assert.equal(s.originalPlace.reviewRequired,true);
 assert.deepEqual(calls,['Hotel Sol 10 Example Street 12345 Madrid ES']);
});
test('ambiguous identical matches and failed search remain reviewable without invented identity or retry',async()=>{
 const p=await prepareStopPlaces({stations:[station('d1')],evidence:[evidence]},{search:async()=>provider([correct,{...correct,placeId:'also-correct'}])});
 assert.equal(p.stations[0].proposedPlace.match,'uncertain');
 const failed=await prepareStopPlaces({stations:[station('d1'),station('d2')],destination:'Madrid'},{search:async()=>{throw new Error('Synthetic unavailable')}});
 assert.equal(failed.providerRequests,1);
 assert.ok(failed.stations.every(s=>s.proposedPlace===null));
});
test('placeholder venues and mismatched evidence never silently acquire a location',async()=>{
 let calls=0;
 const p=await prepareStopPlaces({stations:[{dayId:'d1',stopId:'unknown',label:'غير محدد'}],evidence:[evidence],destination:'Madrid'},{search:async()=>{calls++;return provider([correct])}});
 assert.equal(calls,0);
 assert.equal(p.stations[0].originalPlace,null);
 assert.equal(p.stations[0].proposedPlace,null);
});
