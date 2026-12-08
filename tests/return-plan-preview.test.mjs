import test from 'node:test';
import assert from 'node:assert/strict';
import {returnPlanPreview} from '../server/return-plan-preview.mjs';
import {assertSchema} from './contract-response-check.mjs';
const trip={id:'t',revision:3,days:[{id:'d',date:'2027-01-04',zone:'Europe/Istanbul',startPlace:'Hotel',endPlace:'Hotel',start:540,end:1200,activities:[]}]};
const now=Date.parse('2027-01-04T12:00:00Z');
const manualDeparture={airport:'IST',departureAt:'2027-01-04T23:00:00Z',zone:'Europe/Istanbul'};
const request={baseRevision:3,manualDeparture};
const route={status:'provider_response',source:'Synthetic provider',retrievedAt:'2027-01-04T12:00:00Z',durationMinutes:50,distanceMeters:43000};
const ctx={now,savedPlaces:[{dayId:'d',stopId:'$end',label:'Hotel',placeId:'hotel'}],resolvedDestination:{airport:'IST',zone:'Europe/Istanbul',placeId:'airport',label:'Synthetic airport'},defaults:{airport:{minutes:180,source:'suggested',basis:'Synthetic reserve'},route:{minutes:15,source:'suggested',basis:'Synthetic route'}},observations:[{mode:'taxi',route}]};
test('complete synthetic return preview combines origin, ticket, deadline, and route without mutation',()=>{
 const before=structuredClone(trip),result=returnPlanPreview(trip,request,ctx);
 assertSchema('ReturnPlanPreview',result);
 assert.equal(result.status,'ready_estimate');assert.equal(result.leaveAt,'2027-01-04T18:55:00.000Z');
 assert.equal(result.recommendedAirportArrivalAt,'2027-01-04T20:00:00.000Z');
 assert.equal(result.flight.evidence,'traveler_reported');assert.deepEqual(trip,before);
 assert.equal(result.bookingExecuted,false);
});
test('missing identities or provider evidence never yield a departure recommendation',()=>{
 for(const [change,status] of [[{savedPlaces:[]},'needs_origin'],[{resolvedDestination:null},'needs_destination'],[{observations:[]},'route_unavailable']]){
  const result=returnPlanPreview(trip,request,{...ctx,...change});
  assertSchema('ReturnPlanPreview',result);assert.equal(result.status,status);assert.equal(result.leaveAt,null);
 }
 assert.throws(()=>returnPlanPreview(trip,{...request,baseRevision:2},ctx),/RETURN_REVISION_CONFLICT/);
});
test('protected activity remains unchanged when the return overlaps it',()=>{
 const protectedTrip={...trip,days:[{...trip.days[0],activities:[{id:'booking',title:'Fixed booking',start:1310,duration:30,fixed:true}]}]};
 const result=returnPlanPreview(protectedTrip,request,ctx);
 assert.equal(result.status,'schedule_conflict');assert.equal(result.conflicts[0].protected,true);
 assert.equal(protectedTrip.days[0].activities[0].start,1310);assertSchema('ReturnPlanPreview',result);
});
test('overnight transit preserves arrival date and the absolute schedule',()=>{
 const departureTime='2027-01-04T20:45:00Z';
 const transit={...route,durationMinutes:40,legs:[{steps:[{travelMode:'TRANSIT',transitDetails:{stopDetails:{departureStop:{name:'A'},arrivalStop:{name:'B'},departureTime:'2027-01-04T20:50:00Z',arrivalTime:'2027-01-04T21:25:00Z'}}}]}]};
 const result=returnPlanPreview(trip,{baseRevision:3,requestedLeaveAt:departureTime,mode:'transit'},{...ctx,homeBase:{city:'City'},resolvedDestination:{city:'City',placeId:'city',label:'City'},observations:[{mode:'transit',departureTime,route:transit}]});
 assert.equal(result.status,'ready_estimate');assert.equal(result.options[0].transit.arrivalDate,'2027-01-05');assertSchema('ReturnPlanPreview',result);
});
