import test from 'node:test';
import assert from 'node:assert/strict';
import {newTrip} from '../server/validate.mjs';
import {travelerReadModel} from '../server/traveler-read-model.mjs';
import {makeTripRecord,readTripRecord} from '../server/trip-model.mjs';
import {normalizeGeneration,assembleItinerary} from '../server/itinerary-planner.mjs';
import {assertSchema} from './contract-response-check.mjs';
const day={id:'d1',date:'2027-01-03',zone:'Europe/Madrid',start:540,end:1080,startPlace:'Base',endPlace:'Base',mode:'walk',activities:[]};
test('explicit destination details and party survive record serialization; legacy unknown',()=>{
  const t=newTrip({days:[day],destination:' Girona ',destinationCity:'Girona',destinationCountry:'Spain',travelers:{adults:2,children:1}},'test-trip');
  const restored=readTripRecord(JSON.parse(JSON.stringify(makeTripRecord(t)))).trip;
  const summary=travelerReadModel(restored).summary;
  assert.equal(summary.destination,'Girona');
  assert.equal(summary.destinationCity,'Girona');
  assert.equal(summary.destinationCountry,'Spain');
  assert.equal(summary.travelers,3);
  assert.deepEqual(summary.travelerParty,{adults:2,children:1});
  assertSchema('Trip',restored);assertSchema('TripSummary',summary);
  const old=travelerReadModel(newTrip({days:[day]},'old-trip')).summary;
  assert.equal(old.destination,null);assert.equal(old.travelers,null);assert.equal(old.travelerParty,null);
  for (const travelers of [{adults:0,children:1},{adults:2,children:-1},{adults:2},{adults:2,children:0,other:1}]) {
    assert.throws(()=>newTrip({days:[day],travelers},'invalid'),{code:'TRIP_METADATA_INVALID'});
  }
});
test('generation accepts explicit party without sending it as raw provider input',()=>{
  const raw={requestId:'11111111-1111-4111-8111-111111111111',destination:'Girona',destinationCity:'Girona',destinationCountry:'Spain',travelers:{adults:2,children:1},startDate:day.date,endDate:day.date,planning:{basePlace:'Base',zone:day.zone,mode:'walk',start:540,end:1080},consent:true};
  const normalized=normalizeGeneration(raw,{now:Date.parse('2027-01-01T00:00:00Z')});
  assert.equal(normalized.discoveryInput.travelers,undefined);
  const draft=assembleItinerary(normalized,{activities:[],preview:{trip:{days:[]}}});
  assert.deepEqual(draft.trip.travelers,raw.travelers);
  assert.equal(draft.trip.destinationCity,'Girona');
  assertSchema('Trip',draft.trip);
});
