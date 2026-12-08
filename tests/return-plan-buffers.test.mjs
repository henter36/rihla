import test from 'node:test';
import assert from 'node:assert/strict';
import {returnBuffers} from '../server/return-plan-buffers.mjs';
import {assertSchema} from './contract-response-check.mjs';
const defaults={airport:{minutes:180,source:'policy',basis:'Synthetic documented carrier minimum'},route:{minutes:15,source:'suggested',basis:'Synthetic planning reserve'},carReturn:{minutes:30,source:'suggested',basis:'Synthetic car return reserve'}};
const flight={departureAt:'2027-01-04T23:00:00Z'};
test('documented airport minimum cannot be lowered and earlier arrival remains possible',()=>{
 const p=returnBuffers({flight,defaults,requestedAirportArrivalAt:'2027-01-04T22:00:00Z'});
 assert.equal(p.airportArrivalAt,'2027-01-04T20:00:00.000Z');
 assert.equal(p.buffers[0].adjustable,false);
 const early=returnBuffers({flight,defaults,requestedAirportArrivalAt:'2027-01-04T19:00:00Z'});
 assert.equal(early.airportArrivalAt,'2027-01-04T19:00:00.000Z');
 for(const buffer of early.buffers)assertSchema('ReturnPlanBuffer',buffer);
});
test('suggested reserves may change and car return is not charged for other modes',()=>{
 const p=returnBuffers({flight,defaults,routeBufferMinutes:25,carReturnBufferMinutes:45,carReturnRequired:true});
 assert.equal(p.routeBufferMinutes,25);assert.equal(p.carReturnBufferMinutes,45);
 const ground=returnBuffers({defaults,routeBufferMinutes:0,carReturnBufferMinutes:45});
 assert.equal(ground.airportArrivalAt,null);assert.equal(ground.carReturnBufferMinutes,0);
 assert.deepEqual(ground.buffers.map(b=>b.kind),['route']);
 const suggested={...defaults,airport:{...defaults.airport,source:'suggested'}};
 assert.equal(returnBuffers({flight,defaults:suggested,requestedAirportArrivalAt:'2027-01-04T22:00:00Z'}).airportArrivalAt,'2027-01-04T22:00:00.000Z');
});
test('missing policy or invalid requested deadline does not invent a reserve',()=>{
 assert.equal(returnBuffers({flight,defaults:{route:defaults.route}}),null);
 assert.equal(returnBuffers({flight,defaults,requestedAirportArrivalAt:flight.departureAt}),null);
 assert.equal(returnBuffers({flight,defaults,routeBufferMinutes:-1}),null);
 assert.equal(returnBuffers({flight,defaults,carReturnRequired:true,carReturnBufferMinutes:-1}),null);
});
