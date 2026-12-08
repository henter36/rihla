import test from 'node:test';
import assert from 'node:assert/strict';
import {returnRouteOptions} from '../server/return-plan-route-options.mjs';
import {assertSchema} from './contract-response-check.mjs';
const now=Date.parse('2027-01-04T12:00:00Z');
const route={status:'provider_response',source:'Google Maps',retrievedAt:'2027-01-04T12:00:00Z',durationMinutes:30,distanceMeters:12000};
const input={now,flight:{departureAt:'2027-01-04T23:00:00Z'},airportArrivalAt:'2027-01-04T20:00:00Z',routeBufferMinutes:15,carReturnBufferMinutes:30,zone:'Europe/Istanbul'};
test('flight route estimates compare explicit modes with car return buffer only for available car',()=>{
 const observations=['car','taxi','walk'].map(mode=>({mode,route}));
 const options=returnRouteOptions({...input,observations,carAvailable:true});
 assert.deepEqual(options.map(x=>[x.mode,x.leaveAt]),[['car','2027-01-04T18:45:00.000Z'],['taxi','2027-01-04T19:15:00.000Z'],['walk','2027-01-04T19:15:00.000Z']]);
 for(const row of options)assertSchema('ReturnPlanRoute',row);
 assert.deepEqual(returnRouteOptions({...input,observations,mode:'car'}),[]);
 assert.deepEqual(returnRouteOptions({...input,observations,mode:'taxi'}),[options[1]]);
});
test('invalid or ambiguous provider observations do not fabricate a route',()=>{
 assert.deepEqual(returnRouteOptions({...input,observations:[{mode:'taxi',route},{mode:'taxi',route}]}),[]);
 assert.deepEqual(returnRouteOptions({...input,observations:[{mode:'taxi',route:{...route,status:'unavailable'}},{mode:'walk',route:{...route,distanceMeters:-1}}]}),[]);
 assert.deepEqual(returnRouteOptions({...input,observations:[{mode:'transit',route}]}),[]);
});
test('ground return honors explicit departure and public transport uses actual timetable rather than backwards arithmetic',()=>{
 const departureTime='2027-01-04T18:00:00Z';
 const transitRoute={...route,durationMinutes:30,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:'2027-01-04T18:10:00Z',arrivalTime:'2027-01-04T18:40:00Z'}}}]}]};
 const observations=[{mode:'transit',departureTime,route:transitRoute},{mode:'taxi',route}];
 const options=returnRouteOptions({now,zone:'Europe/Istanbul',leaveAt:departureTime,observations});
 assert.equal(options.find(x=>x.mode==='transit').durationMinutes,40);
 assert.equal(options.find(x=>x.mode==='transit').estimatedArrivalAt,'2027-01-04T18:40:00.000Z');
 assert.equal(options.find(x=>x.mode==='taxi').leaveAt,departureTime.replace('Z','.000Z'));
 assert.equal(returnRouteOptions({...input,observations,mode:'transit'})[0].leaveAt,'2027-01-04T18:00:00.000Z');
 assert.deepEqual(returnRouteOptions({...input,airportArrivalAt:'2027-01-04T18:50:00Z',observations,mode:'transit'}),[]);
});
