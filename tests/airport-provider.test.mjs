import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGoogleAirportLookup,configuredGoogleAirportLookup,createGoogleSelectedAirportLookup} from '../server/airport-provider.mjs';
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

test('deployment loads an operator registry once, without calls or default activation',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'rihla-airport-registry-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'airports.json');
 let calls=0;
 const fetcher=async()=>{calls++;return response(details)};
 assert.equal(configuredGoogleAirportLookup({env:{},fetcher}),undefined);
 assert.throws(()=>configuredGoogleAirportLookup({env:{RIHLA_AIRPORT_REGISTRY_FILE:'relative.json'},fetcher}),/AIRPORT_REGISTRY_FILE_INVALID/);
 assert.throws(()=>configuredGoogleAirportLookup({env:{RIHLA_AIRPORT_REGISTRY_FILE:path},fetcher}),/AIRPORT_REGISTRY_FILE_INVALID/);
 writeFileSync(path,'not JSON');
 assert.throws(()=>configuredGoogleAirportLookup({env:{RIHLA_AIRPORT_REGISTRY_FILE:path},fetcher}),/AIRPORT_REGISTRY_FILE_INVALID/);
 writeFileSync(path,JSON.stringify([row]));
 const lookup=configuredGoogleAirportLookup({env:{RIHLA_AIRPORT_REGISTRY_FILE:path,GOOGLE_MAPS_API_KEY:'synthetic'},fetcher});
 assert.equal(calls,0);
 writeFileSync(path,JSON.stringify([]));
 assert.deepEqual(await lookup({airport:'IST'}),[row]);
 assert.equal(calls,1);
 const reloaded=configuredGoogleAirportLookup({env:{RIHLA_AIRPORT_REGISTRY_FILE:path,GOOGLE_MAPS_API_KEY:'synthetic'},fetcher});
 assert.deepEqual(await reloaded({airport:'IST'}),[]);
 assert.equal(calls,1);
});

test('selected airport details are verified without claiming IATA or terminal identity',async()=>{
 const calls=[],body={...details,displayName:{text:'Synthetic airport'}};
 const lookup=createGoogleSelectedAirportLookup({env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher:async (url,options)=>{calls.push({url,mask:options.headers['X-Goog-FieldMask']});return response(body)}});
 assert.deepEqual(await lookup({placeId:row.placeId}),{placeId:row.placeId,types:['airport'],zone:row.zone,label:'Synthetic airport'});
 assert.equal(calls[0].mask,'id,types,timeZone,displayName');
 assert.equal(await lookup({placeId:'../../wrong'}),null);
 assert.equal(calls.length,1);
 for(const bad of [{...body,id:'different'},{...body,types:['restaurant']},{...body,timeZone:{id:'Invalid/Zone'}},{...body,displayName:null}]){
  const rejected=createGoogleSelectedAirportLookup({env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher:async()=>response(bad)});
  assert.equal(await rejected({placeId:row.placeId}),null);
 }
});
