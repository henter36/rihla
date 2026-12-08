import test from 'node:test';
import assert from 'node:assert/strict';
import {readReturnRouteObservations} from '../server/return-plan-route-reader.mjs';
import {returnPlanPreview} from '../server/return-plan-preview.mjs';
const now=Date.parse('2027-01-04T12:00:00Z');
const origin={point:{placeId:'hotel',label:'Hotel'}},destination={placeId:'airport',label:'Airport'};
const result={status:'provider_response',source:'Synthetic provider',retrievedAt:'2027-01-04T12:00:00Z',durationMinutes:50,distanceMeters:43000};
test('road geometry is requested once for car and taxi, alongside walk and explicit transit',async()=>{
 const calls=[],departureTime='2027-01-04T18:00:00Z';
 const rows=await readReturnRouteObservations({origin,destination,carAvailable:true,now,transitDepartureAt:departureTime},{env:{},route:async input=>{calls.push(input);return result}});
 assert.deepEqual(rows.map(r=>r.mode),['car','taxi','walk','transit']);
 assert.deepEqual(calls.map(c=>c.mode),['car','walk','transit']);
 assert.deepEqual(calls[2],{originPlaceId:'hotel',destinationPlaceId:'airport',mode:'transit',departureTime});
 assert.equal(rows[0].route,rows[1].route);
});
test('missing or mixed endpoints make no provider request; unconfirmed car and past transit are excluded',async()=>{
 const calls=[],route=async input=>{calls.push(input);return result};
 for(const input of [{origin:{point:{placeId:null}},destination},{origin,destination:{placeId:null}},{origin:{...origin,location:{latitude:1,longitude:1}},destination}]){
  assert.deepEqual(await readReturnRouteObservations({...input,now},{route}),[]);
 }
 assert.equal(calls.length,0);
 const rows=await readReturnRouteObservations({origin,destination,now,transitDepartureAt:'2027-01-04T11:00:00Z'},{route});
 assert.deepEqual(rows.map(r=>r.mode),['taxi','walk']);
 assert.deepEqual(calls.map(c=>c.mode),['car','walk']);
});
test('current-location coordinates are forwarded only for the resolved request and failed reads are not retried',async()=>{
 const calls=[],location={latitude:24.7,longitude:46.7};
 const rows=await readReturnRouteObservations({origin:{point:{placeId:null},location},destination,mode:'taxi',now},{route:async input=>{calls.push(input);throw new Error('Synthetic failure')}});
 assert.deepEqual(rows,[]);assert.deepEqual(calls,[{originPoint:location,destinationPlaceId:'airport',mode:'car'}]);
});
test('existing provider adapter can feed a complete preview with synthetic HTTP responses',async()=>{
 const calls=[],fetcher=async (url,options)=>{
  calls.push({url,body:JSON.parse(options.body)});
  assert.equal(url,'https://routes.googleapis.com/directions/v2:computeRoutes');
  return new Response(JSON.stringify({routes:[{duration:'3000s',distanceMeters:43000}]}),{headers:{'Content-Type':'application/json'}});
 };
 const observations=await readReturnRouteObservations({origin,destination,mode:'taxi',now},{env:{GOOGLE_MAPS_API_KEY:'synthetic'},fetcher});
 assert.equal(calls.length,1);
 assert.equal(calls[0].body.travelMode,'DRIVE');
 const trip={id:'t',revision:1,days:[{id:'d',date:'2027-01-04',zone:'Europe/Istanbul',startPlace:'Hotel',endPlace:'Hotel',start:540,end:1200,activities:[]}]};
 const evaluated=returnPlanPreview(trip,{baseRevision:1,mode:'taxi',manualDeparture:{airport:'IST',departureAt:'2027-01-04T23:00:00Z',zone:'Europe/Istanbul'}},{now:Math.max(now,Date.parse(observations[0].route.retrievedAt)),savedPlaces:[{dayId:'d',stopId:'$end',label:'Hotel',placeId:'hotel'}],resolvedDestination:{airport:'IST',zone:'Europe/Istanbul',...destination},defaults:{airport:{minutes:180,source:'suggested',basis:'Synthetic'},route:{minutes:15,source:'suggested',basis:'Synthetic'}},observations});
 assert.equal(evaluated.status,'ready_estimate');assert.equal(evaluated.leaveAt,'2027-01-04T18:55:00.000Z');
});
