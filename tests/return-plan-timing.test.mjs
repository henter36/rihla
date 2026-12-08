import test from 'node:test';
import assert from 'node:assert/strict';
import {flightReturnTiming,groundReturnTiming} from '../server/return-plan-timing.mjs';
const now=Date.parse('2027-01-03T06:00:00Z');
const flight={departureAt:'2027-01-05T02:00:00+03:00',airportArrivalAt:'2027-01-04T23:00:00+03:00',routeDurationMinutes:50,routeBufferMinutes:15,carReturnBufferMinutes:0,now};
test('flight preview preserves an explicit deadline across midnight and separates route and car return buffers',()=>{
 assert.deepEqual(flightReturnTiming(flight),{leaveAt:'2027-01-04T18:55:00.000Z',estimatedArrivalAt:'2027-01-04T19:45:00.000Z',recommendedAirportArrivalAt:'2027-01-04T20:00:00.000Z'});
 assert.equal(flightReturnTiming({...flight,carReturnBufferMinutes:20}).leaveAt,'2027-01-04T18:35:00.000Z');
});
test('flight preview does not fabricate timing from invalid, missing or elapsed evidence',()=>{
 for(const change of [{departureAt:null},{airportArrivalAt:'2027-01-05T02:00:00+03:00'},{airportArrivalAt:'2027-02-30T23:00:00+03:00'},{airportArrivalAt:'2027-01-04T24:00:00+03:00'},{routeDurationMinutes:-1},{routeBufferMinutes:undefined},{carReturnBufferMinutes:0.5},{now:Date.parse('2027-01-04T18:55:00Z')}])assert.equal(flightReturnTiming({...flight,...change}),null);
});
test('ground return has no fictitious airport deadline and can span a clock change',()=>{
 assert.deepEqual(groundReturnTiming({leaveAt:'2027-03-28T01:30:00+01:00',routeDurationMinutes:90,now}),{leaveAt:'2027-03-28T00:30:00.000Z',estimatedArrivalAt:'2027-03-28T02:00:00.000Z'});
 assert.equal(groundReturnTiming({leaveAt:'2027-03-28T01:30:00',routeDurationMinutes:90,now}),null);
 assert.equal(groundReturnTiming({leaveAt:'2027-03-28T01:30:00+01:00',routeDurationMinutes:Number.MAX_SAFE_INTEGER,now}),null);
});
