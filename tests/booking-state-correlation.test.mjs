import test from 'node:test';
import assert from 'node:assert/strict';
import {bookingStateCorrelationKey} from '../server/booking-state-correlation.mjs';
import {extractStructuredBookingMail} from '../server/booking-mail-extraction.mjs';

const key=Buffer.alloc(32,7);
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'PRIVATE-REF',reservationStatus:'ReservationConfirmed',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'RUH',address:{addressLocality:'Riyadh',addressCountry:'SA'}},arrivalAirport:{iataCode:'MAD',address:{addressLocality:'Madrid',addressCountry:'ES'}},departureTime:'2027-01-15T08:00:00+03:00',arrivalTime:'2027-01-15T13:00:00+01:00'}};
const candidate=(data,includeFlightSegments=true)=>extractStructuredBookingMail('<script type="application/ld+json">'+JSON.stringify(data)+'</script>',{includeFlightSegments})[0];
const identity=(candidate,ownerId='owner_A',issuerKey='issuer')=>bookingStateCorrelationKey(key,{ownerId,issuerKey,candidate});

test('state-independent exact flight evidence isolates departure, direction, reference, issuer and owner',()=>{
 const original=candidate(flight),base=identity(original),f=flight.reservationFor;
 assert.match(base,/^[a-f0-9]{64}$/);
 assert.equal(identity(candidate({...flight,reservationStatus:'ReservationCancelled'})),base);
 for(const variation of [
  {...flight,reservationNumber:'PRIVATE-OTHER'},
  {...flight,reservationFor:{...f,departureTime:'2027-01-15T09:00:00+03:00'}},
  {...flight,reservationFor:{...f,departureAirport:f.arrivalAirport,arrivalAirport:f.departureAirport}},
  {...flight,reservationFor:{...f,arrivalTime:'2027-01-15T14:00:00+01:00'}}
 ])assert.notEqual(identity(candidate(variation)),base);
 assert.notEqual(identity(original,'owner_B'),base);
 assert.notEqual(identity(original,'owner_A','other-issuer'),base);
 assert.equal(identity(original,'owner_A',null),null);
 assert.equal(identity(candidate({...flight,reservationNumber:undefined})),null);
 assert.equal(identity(candidate(flight,false)),null);
 assert.equal(identity(candidate({...flight,reservationFor:{...f,departureTime:'2027-01-15T08:00:00'}})),null);
 assert.equal(identity({...original,extracted:{...original.extracted,method:'model_extraction'}}),null);
 assert.equal(identity({...original,reservationState:'unknown'}),null);
});
