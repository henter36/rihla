import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveReturnAirport} from '../server/return-airport-identity.mjs';
const flight={airport:'IST',zone:'Europe/Istanbul',terminal:null,evidence:'traveler_reported',departureAt:'2027-01-05T20:00:00Z',bookingItemId:'private-item'};
const row={airport:'IST',zone:'Europe/Istanbul',terminal:null,placeId:'airport',label:'Synthetic airport',sourceUrl:'https://example.invalid/airports/IST'};
test('airport lookup receives only the code and terminal, and requires an exact source-backed identity',async()=>{
 const calls=[];
 const result=await resolveReturnAirport(flight,{lookupAirport:async input=>{calls.push(input);return [{...row,airport:'SAW'},row]}});
 assert.deepEqual(calls,[{airport:'IST',terminal:null}]);
 assert.deepEqual(result,{airport:'IST',zone:'Europe/Istanbul',terminal:null,placeId:'airport',label:'Synthetic airport'});
});
test('reject incomplete evidence, wrong terminal, zone, source and ambiguous place IDs',async()=>{
 for(const rows of [[],[null,undefined],[{...row,zone:'Asia/Riyadh'}],[{...row,terminal:'T1'}],[{...row,sourceUrl:'ftp://example.invalid'}],[{...row,sourceUrl:null}],[{...row,placeId:null}],[row,{...row,placeId:'different'}]]){
  assert.equal(await resolveReturnAirport(flight,{lookupAirport:async()=>rows}),null);
 }
 const terminal={...flight,terminal:'T1'};
 assert.equal(await resolveReturnAirport(terminal,{lookupAirport:async()=>[row]}),null);
 assert.equal((await resolveReturnAirport(terminal,{lookupAirport:async()=>[{...row,terminal:'T1',placeId:'terminal-one'}]})).placeId,'terminal-one');
 assert.equal(await resolveReturnAirport(flight,{lookupAirport:async()=>{throw new Error('unavailable')}}),null);
});
test('an unreviewed or malformed flight cannot start the lookup',async()=>{
 let calls=0;
 const lookupAirport=async()=>{calls++;return [row]};
 for(const item of [{...flight,evidence:'details_missing'},{...flight,airport:'ist'},{...flight,zone:'Unknown/Zone'}]){
  assert.equal(await resolveReturnAirport(item,{lookupAirport}),null);
 }
 assert.equal(calls,0);
});
