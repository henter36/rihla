import test from 'node:test';
import assert from 'node:assert/strict';
import {proposeBookingAssociation} from '../server/booking-association.mjs';
const trip=(id,destination='Madrid',first='2027-01-04',last='2027-01-08')=>({id,revision:3,destination,days:[{date:first},{date:last}]});
const hotel={status:'pending_link',reportedState:'reported_confirmed',extracted:{kind:'lodging',title:'Hotel Sol',city:'Madrid',country:'ES',startDate:'2027-01-05',endDate:'2027-01-07'}};
test('a matching booking automatically associates to its owner trip but is not confirmed or written',()=>{
 const trips=[trip('a'),trip('b','Barcelona'),trip('c','Madrid','2027-02-01','2027-02-05')];
 const before=structuredClone({hotel,trips});
 const p=proposeBookingAssociation(hotel,{trips});
 assert.deepEqual(p,{state:'auto_linked_needs_review',candidates:[{tripId:'a',baseRevision:3,reason:'lodging_overlap'}],issues:[],reviewRequired:true});
 assert.deepEqual({hotel,trips},before);
});
test('multiple matching trips and cancelled or conflicting reservations retain visible uncertainty',()=>{
 const trips=[trip('a'),trip('b')];
 const p=proposeBookingAssociation({...hotel,reportedState:'reported_cancelled'},{trips,conflictingTripIds:['b']});
 assert.equal(p.state,'ambiguous_needs_review');
 assert.deepEqual(p.candidates.map(c=>c.tripId),['a','b']);
 assert.deepEqual(p.issues,['reported_cancelled','multiple_trips','schedule_conflict']);
 assert.equal(proposeBookingAssociation(hotel,{trips:[trip('a','Madrid, US')]}).state,'unmatched');
});
test('explicit forwarding alias preserves the intended trip with a mismatch warning; missing bound trip does not choose another',()=>{
 const trips=[trip('a','Barcelona'),trip('b')];
 const p=proposeBookingAssociation(hotel,{trips,boundTripId:'a',conflictingTripIds:['a']});
 assert.deepEqual(p.candidates,[{tripId:'a',baseRevision:3,reason:'explicit_trip_alias'}]);
 assert.ok(p.issues.includes('bound_trip_mismatch'));
 assert.ok(p.issues.includes('schedule_conflict'));
 assert.deepEqual(proposeBookingAssociation(hotel,{trips,boundTripId:'missing'}).issues,['bound_trip_unavailable']);
});
test('return flight uses its departure city and date only when present; arrival is never read as departure',()=>{
 const flight={status:'pending_link',reportedState:'reported_confirmed',extracted:{kind:'flight',city:'Riyadh',country:'SA',from:'MAD',to:'RUH',startDate:'2027-01-09'}};
 const trips=[trip('a')],placeEvidence=[{role:'departure_airport',source:'reservation_markup',iataCode:'MAD',address:{city:'Madrid',country:'ES'}}];
 assert.equal(proposeBookingAssociation(flight,{trips,placeEvidence}).state,'unmatched');
 const explicit={...flight,extracted:{...flight.extracted,flightSegments:[{source:'structured_markup',departureAirport:'MAD',departureLocalDate:'2027-01-08',unverifiedFields:[]}]}};
 assert.deepEqual(proposeBookingAssociation(explicit,{trips,placeEvidence}).candidates,[{tripId:'a',baseRevision:3,reason:'flight_departure'}]);
});
test('never reattach a user-unlinked, reviewed, or duplicate record automatically',()=>{
 const trips=[trip('a')];
 assert.equal(proposeBookingAssociation(hotel,{trips,unlinkedByTraveler:true}).state,'unchanged');
 assert.equal(proposeBookingAssociation({...hotel,review:{state:'user_confirmed'}},{trips}).state,'unchanged');
 assert.equal(proposeBookingAssociation({...hotel,duplicateOf:{tripId:'a',bookingId:'known'}},{trips}).state,'duplicate');
});
