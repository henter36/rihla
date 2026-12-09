import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoogleAirportLookup} from '../server/airport-provider.mjs';
const row={airport:'IST',terminal:null,placeId:'synthetic-airport',zone:'Europe/Istanbul',label:'Synthetic airport',sourceUrl:'https://example.invalid/airport'};
const details={id:row.placeId,types:['airport'],timeZone:{id:row.zone}};
const response=body=>new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}});
test('configured airport mapping is verified by one request-local Google Details call',async()=>{
 const calls=[];
 const lookup=createGoogleAirportLookup([row],{env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher:async (url,options)=>{calls.push({url,options});return response(details)}});
 assert.deepEqual(await lookup({airport:'IST',terminal:null}),[row]);
 assert.equal(calls.length,1);
 assert.equal(calls[0].url,'https://places.googleapis.com/v1/places/synthetic-airport');
 assert.equal(calls[0].options.headers['X-Goog-FieldMask'],'id,types,timeZone');
 assert.equal(calls[0].options.redirect,'error');
 assert.deepEqual(await lookup({airport:'IST',terminal:'T1'}),[]);
 assert.deepEqual(await lookup({airport:'SAW',terminal:null}),[]);
 assert.equal(calls.length,1);
});
test('no fallback or automatic retry for invalid identity, zone or missing provider',async()=>{
 for(const data of [{...details,id:'different'},{...details,timeZone:{id:'Asia/Riyadh'}},{...details,types:['restaurant']},{id:row.placeId},null]){
  let calls=0;
  const lookup=createGoogleAirportLookup([row],{env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher:async()=>{calls++;return response(data)}});
  assert.deepEqual(await lookup({airport:'IST'}),[]);
  assert.equal(calls,1);
 }
 let calls=0;
 const absent=createGoogleAirportLookup([row],{env:{},fetcher:async()=>{calls++;return response(details)}});
 assert.deepEqual(await absent({airport:'IST'}),[]);
 assert.equal(calls,0);
});
test('registry rejects ambiguous or malformed mappings and does not retain caller-mutable values',async()=>{
 assert.throws(()=>createGoogleAirportLookup([row,{...row,placeId:'other'}]),/AIRPORT_REGISTRY_DUPLICATE/);
 assert.throws(()=>createGoogleAirportLookup([{...row,sourceUrl:'file:///synthetic'}]),/AIRPORT_REGISTRY_INVALID/);
 const mutable={...row};
 const lookup=createGoogleAirportLookup([mutable],{env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher:async()=>response(details)});
 mutable.placeId='different';
 assert.deepEqual(await lookup({airport:'IST'}),[row]);
});
