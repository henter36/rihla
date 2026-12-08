import test from 'node:test';
import assert from 'node:assert/strict';
import {extractStructuredBookingMail} from '../server/booking-mail-extraction.mjs';
import {bookingFactIdentity} from '../server/booking-fact-identity.mjs';
const html=x=>'<script type="application/ld+json">'+JSON.stringify(x)+'</script>';
const hotel={'@context':'https://schema.org','@type':'LodgingReservation',reservationNumber:'SYNTHETIC',reservationStatus:'ReservationConfirmed',underName:{name:'Private guest',address:{streetAddress:'Private home'}},reservationFor:{'@type':'Hotel',name:'Synthetic Hotel',address:{streetAddress:'10 Example Street',postalCode:'12345',addressLocality:'Madrid',addressRegion:'Madrid',addressCountry:'ES'},geo:{latitude:'40.123',longitude:-3.456},telephone:'Private telephone'},checkinTime:'2027-01-04',checkoutTime:'2027-01-05'};
const flight={'@context':'https://schema.org','@type':'FlightReservation',reservationNumber:'SYNTHETIC-FLIGHT',reservationFor:{'@type':'Flight',departureAirport:{iataCode:'MAD',name:'Synthetic departure',geo:{latitude:40,longitude:-3}},arrivalAirport:{iataCode:'RUH',name:'Synthetic arrival',address:{addressLocality:'Riyadh',addressCountry:'SA'},geo:{latitude:24,longitude:46}},departureTime:'2027-01-05T10:00:00+01:00',arrivalTime:'2027-01-05T18:00:00+03:00'}};
test('opt-in preserves full venue address and explicit coordinates without guest data or changing booking facts',()=>{
 const [old]=extractStructuredBookingMail(html(hotel));
 const [next]=extractStructuredBookingMail(html(hotel),{includePlaceEvidence:true});
 const {placeEvidence,...legacy}=next;
 assert.deepEqual(legacy,old);
 assert.deepEqual(placeEvidence,[{role:'lodging',name:'Synthetic Hotel',iataCode:null,address:{streetAddress:'10 Example Street',postalCode:'12345',city:'Madrid',region:'Madrid',country:'ES'},point:{latitude:40.123,longitude:-3.456},source:'reservation_markup',reviewRequired:true}]);
 assert.equal(JSON.stringify(placeEvidence).includes('Private'),false);
 const identity=candidate=>bookingFactIdentity(Buffer.alloc(32,1),{ownerId:'owner',tripId:null,issuerKey:'issuer',reference:candidate.reference,extracted:candidate.extracted,reservationState:candidate.reservationState});
 assert.deepEqual(identity(old),identity(next));
});
test('untrusted or incomplete coordinates are not guessed and invalid address fields are omitted',()=>{
 for(const geo of [{latitude:91,longitude:0},{latitude:'',longitude:0},{latitude:true,longitude:0},{latitude:40},{latitude:'1e1',longitude:0}]){
  const [item]=extractStructuredBookingMail(html({...hotel,reservationFor:{...hotel.reservationFor,geo,address:{...hotel.reservationFor.address,streetAddress:'<script>',postalCode:'x'.repeat(41)}}}),{includePlaceEvidence:true});
  assert.equal(item.placeEvidence[0].point,null);assert.equal(item.placeEvidence[0].address.streetAddress,null);assert.equal(item.placeEvidence[0].address.postalCode,null);
 }
});
test('flight airport roles remain distinct and place enrichment does not invent a departure time or confirmation',()=>{
 const [item]=extractStructuredBookingMail(html(flight),{includePlaceEvidence:true});
 assert.deepEqual(item.placeEvidence.map(e=>[e.role,e.iataCode,e.point]),[['departure_airport','MAD',{latitude:40,longitude:-3}],['arrival_airport','RUH',{latitude:24,longitude:46}]]);
 assert.equal(item.extracted.startTime,1080);assert.equal(item.extracted.flightSegments,undefined);
 assert.equal(item.reviewRequired,true);
 const [cancelled]=extractStructuredBookingMail(html({...hotel,reservationStatus:'ReservationCancelled'}),{includePlaceEvidence:true});
 assert.equal(cancelled.reservationState,'reported_cancelled');assert.equal(cancelled.placeEvidence[0].reviewRequired,true);
});
