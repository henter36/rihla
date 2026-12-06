import test from 'node:test';
import assert from 'node:assert/strict';
import {enrichTripGap} from '../server/trip-gap-options.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-01T08:00:00Z'),at=new Date(now).toISOString(),clock=()=>now;
const trip={id:'t',revision:2,destination:'Dammam',travelers:{adults:2,children:1},days:['2027-01-15','2027-01-16','2027-01-17'].map((date,i)=>({id:'d'+i,date}))};
const homeBase={city:'Riyadh',country:'Saudi Arabia',airport:'RUH',hasCar:true};
const identity={tripId:'t',revision:2,home:{...homeBase,placeId:'city-riyadh'},destination:{label:'Dammam',country:'Saudi Arabia',airport:'DMM',placeId:'city-dammam'}};
const arrival={id:'arrival',kind:'arrival_missing',dayIds:['d0'],detail:'Missing arrival',options:[]};
const departure={...arrival,id:'departure',kind:'departure_missing',dayIds:['d2']};
const lodging={id:'lodging',kind:'lodging_missing',dayIds:['d0','d1'],detail:'Missing hotel',options:[]};
const goodRoute={status:'provider_response',source:'Google Maps',durationMinutes:240,distanceMeters:400000,retrievedAt:at};
const offer=(query,extra={})=>({id:'a',query,available:true,title:'Example offer',detail:'Provider result',url:'https://provider.invalid/offer',price:{amount:100,currency:'SAR'},retrievedAt:at,...extra});
const adapter=search=>({source:'Synthetic provider',hosts:['provider.invalid'],search});
test('hotel options use exact checkout and traveler party; no unconfigured provider claims',async()=>{
 let calls=0;
 const hotelProvider=adapter(async q=>{
  calls++;
  assert.deepEqual(q,{kind:'hotel',destination:'Dammam',checkIn:'2027-01-15',checkOut:'2027-01-17',party:{adults:2,children:1}});
  return [offer(q)];
 });
 assert.deepEqual((await enrichTripGap(trip,lodging,{clock})).options,[]);
 const result=await enrichTripGap(trip,lodging,{clock,hotelProvider});
 assert.equal(calls,1);assert.equal(result.options.length,1);assertSchema('TripGap',result);
});
test('reject stale, wrong-scope, untrusted link and unavailable provider offers',async()=>{
 const hotelProvider=adapter(async q=>[
  offer(q,{retrievedAt:'2026-12-31T08:00:00.000Z'}),offer({...q,checkOut:'2027-01-18'}),
  offer(q,{url:'https://wrong.invalid/a'}),offer(q,{available:false}),offer(q,{price:{amount:-1,currency:'SAR'}}),
  offer(q,{id:'valid',price:null})
 ]);
 const result=await enrichTripGap(trip,lodging,{clock,hotelProvider});
 assert.equal(result.options.length,1);assert.equal(result.options[0].price,null);
});
test('flight and driving use explicit identity and reverse direction on departure',async()=>{
 const calls=[],queries=[];
 const route=async x=>{calls.push(x);return goodRoute};
 const flightProvider=adapter(async q=>{queries.push(q);return [offer(q)]});
 for(const gap of [arrival,departure]){
  const result=await enrichTripGap(trip,gap,{homeBase,identity,clock,route,flightProvider});
  assertSchema('TripGap',result);assert.deepEqual(result.options.map(x=>x.kind),['flight','drive']);
  assert.equal(result.options[1].price,null);assert.equal(result.options[1].distanceKm,400);
 }
 assert.deepEqual(calls.map(x=>[x.originPlaceId,x.destinationPlaceId]),[['city-riyadh','city-dammam'],['city-dammam','city-riyadh']]);
 assert.deepEqual(queries.map(q=>[q.originAirport,q.destinationAirport,q.date]),[['RUH','DMM','2027-01-15'],['DMM','RUH','2027-01-17']]);
});
test('missing identity, stale revision or no car never causes a route request',async()=>{
 let calls=0;const route=async()=>{calls++;return goodRoute};
 for(const options of [{homeBase},{homeBase,identity:{...identity,revision:1}},{homeBase:{...homeBase,hasCar:false},identity}]){
  assert.deepEqual((await enrichTripGap(trip,arrival,{clock,route,...options})).options,[]);
 }
 assert.equal(calls,0);
});
test('long driving estimates remain eligible with a warning; failed routes are not retried',async()=>{
 let calls=0;
 const route=async()=>{calls++;return {...goodRoute,durationMinutes:660,distanceMeters:1050000}};
 const long=await enrichTripGap(trip,arrival,{clock,route,homeBase,identity});
 assert.equal(long.options[0].driveMinutes,660);assert.equal(long.options[0].distanceKm,1050);assert.match(long.options[0].detail,/رحلة طويلة/);
 assert.equal(calls,1);
 const failed=await enrichTripGap(trip,arrival,{clock,homeBase,identity,route:async()=>{throw Error('unavailable')}});
 assert.deepEqual(failed.options,[]);
});
