import test from 'node:test';
import assert from 'node:assert/strict';
import {transitTimeline,returnTransitTimeline} from '../server/research-transport.mjs';
import {assertSchema} from './contract-response-check.mjs';
const step=(departureTime,arrivalTime)=>({travelMode:'TRANSIT',transitDetails:{stopDetails:{departureTime,arrivalTime,departureStop:{name:'A'},arrivalStop:{name:'B'}}}});
const result=(departure,arrival,durationMinutes=40)=>({durationMinutes,legs:[{steps:[step(departure,arrival)]}]});
test('return transit retains midnight dates and absolute arrivals without altering daily route review',()=>{
 const requestedAt='2027-01-04T22:45:00Z',zone='Europe/Madrid';
 const route=result('2027-01-04T22:50:00Z','2027-01-04T23:25:00Z');
 assert.throws(()=>transitTimeline(route,requestedAt,{date:'2027-01-04',zone}),{code:'OVERNIGHT_ROUTE_UNSUPPORTED'});
 const timeline=returnTransitTimeline(route,requestedAt,zone);
 assert.equal(timeline.boardings[0].departureDate,'2027-01-04');
 assert.equal(timeline.boardings[0].departureLocal,1430);
 assert.equal(timeline.boardings[0].arrivalDate,'2027-01-05');
 assert.equal(timeline.boardings[0].arrivalLocal,25);
 assert.equal(timeline.arrivalDate,'2027-01-05');
 assert.equal(timeline.arrivalMs,Date.parse('2027-01-04T23:25:00Z'));
 assertSchema('TransitTimeline',timeline);
});
test('absolute timestamps distinguish the repeated clock hour without inventing a connection',()=>{
 const timeline=returnTransitTimeline(result('2027-10-31T00:45:00Z','2027-10-31T01:15:00Z',40),'2027-10-31T00:35:00Z','Europe/Madrid');
 assert.equal(timeline.boardings[0].departureLocal,165);
 assert.equal(timeline.boardings[0].arrivalLocal,135);
 assert.equal(timeline.arrivalMs-Date.parse('2027-10-31T00:35:00Z'),40*60000);
 assert.throws(()=>returnTransitTimeline(result('2027-10-31T01:45:00Z','2027-10-31T01:15:00Z'),'2027-10-31T00:35:00Z','Europe/Madrid'),{code:'TRANSIT_TIMELINE_CONFLICT'});
});
