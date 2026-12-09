import test from 'node:test';
import assert from 'node:assert/strict';
import {returnFlightChoice} from '../server/return-plan-flight-choice.mjs';
import {assertSchema} from './contract-response-check.mjs';
const trip={id:'t',days:[{date:'2027-01-04'}]},now=Date.parse('2027-01-04T12:00:00Z');
const segment={id:'s',departureAirport:'IST',arrivalAirport:'RUH',departureAt:'2027-01-04T23:00:00Z',arrivalAt:'2027-01-05T03:00:00Z',departureZone:'Europe/Istanbul',departureLocalDate:'2027-01-05',departureLocalMinute:120,terminal:null,source:'structured_markup',unverifiedFields:['terminal']};
const item={id:'b',status:'linked',review:{state:'user_confirmed',tripId:'t'},reportedState:'reported_confirmed',extracted:{kind:'flight',title:'IST → RUH',from:'IST',to:'RUH',startDate:'2027-01-05',startTime:360,flightSegments:[segment]}};
const manual={airport:'IST',departureAt:segment.departureAt,zone:segment.departureZone,bookingItemId:'b'};
test('only linked departure evidence with matching zone and explicit instant is selected',()=>{
 const selected=returnFlightChoice(trip,{items:[item],now});
 assert.equal(selected.status,'flight_selected');assert.equal(selected.flight.evidence,'linked_user_confirmed');
 assertSchema('ReturnPlanFlightChoice',selected.flight);
 const old={...item,extracted:{...item.extracted,flightSegments:undefined}};
 const missing=returnFlightChoice(trip,{items:[old],now});
 assert.equal(missing.status,'needs_departure_details');assert.equal(missing.flight.departureAt,null);
 assert.equal(returnFlightChoice(trip,{items:[{...item,review:{...item.review,tripId:'other'}}],now}).status,'no_flight');
});
test('multiple candidates require choice and cancelled records cannot be overridden manually',()=>{
 const other={...item,id:'b2'};
 assert.equal(returnFlightChoice(trip,{items:[item,other],now}).status,'choose_flight');
 assert.equal(returnFlightChoice(trip,{items:[item,other],bookingItemId:'b',segmentId:'s',now}).flight.bookingItemId,'b');
 assert.equal(returnFlightChoice(trip,{items:[item],bookingItemId:'other',now}).status,'needs_departure_details');
 const cancelled={...item,id:'cancel',status:'pending_link',reportedState:'reported_cancelled'};
 assert.equal(returnFlightChoice(trip,{items:[item,cancelled],manualDeparture:manual,now}).status,'needs_departure_details');
});
test('manual ticket details may complete missing zone but cannot override a known departure',()=>{
 const incomplete={...item,extracted:{...item.extracted,flightSegments:[{...segment,departureZone:null,unverifiedFields:['departureZone','terminal']}]}};
 const chosen=returnFlightChoice(trip,{items:[incomplete],manualDeparture:manual,now});
 assert.equal(chosen.status,'flight_selected');assert.equal(chosen.flight.evidence,'traveler_reported');
 assertSchema('ReturnPlanFlightChoice',chosen.flight);
 assert.equal(returnFlightChoice(trip,{items:[incomplete],manualDeparture:{...manual,departureAt:'2027-01-05T00:00:00Z'},now}).status,'needs_departure_details');
 assert.equal(returnFlightChoice(trip,{items:[incomplete],manualDeparture:{...manual,zone:'Invalid/Zone'},now}).status,'needs_departure_details');
 assert.equal(returnFlightChoice(trip,{items:[item],now:Date.parse('2027-01-05T00:00:00Z')}).status,'needs_departure_details');
});

test('manual details for a selected return segment use its departure airport, not the booking origin',()=>{
 const outbound={...segment,id:'outbound',departureAirport:'RUH',arrivalAirport:'IST',departureAt:'2026-12-28T09:00:00Z',departureZone:'Asia/Riyadh',departureLocalDate:'2026-12-28',departureLocalMinute:720};
 const roundTrip={...item,extracted:{...item.extracted,from:'RUH',to:'RUH',flightSegments:[outbound,segment]}};
 const selected=returnFlightChoice(trip,{items:[roundTrip],segmentId:'s',manualDeparture:manual,now});
 assert.equal(selected.status,'flight_selected');
 assert.equal(selected.flight.segmentId,'s');
 assert.equal(selected.flight.airport,'IST');
 assert.equal(selected.flight.evidence,'traveler_reported');
 assert.equal(returnFlightChoice(trip,{items:[roundTrip],segmentId:'s',manualDeparture:{...manual,airport:'RUH'},now}).status,'needs_departure_details');
 const legacy={...item,extracted:{...item.extracted,flightSegments:undefined}};
 assert.equal(returnFlightChoice(trip,{items:[legacy],manualDeparture:{...manual,airport:'RUH'},now}).status,'needs_departure_details');
});

test('single segment without trusted airport retains the aggregate-origin check',()=>{
 const incomplete={...item,extracted:{...item.extracted,flightSegments:[{...segment,source:'model',unverifiedFields:['departureAirport']}]}};
 assert.equal(returnFlightChoice(trip,{items:[incomplete],manualDeparture:{...manual,airport:'RUH'},now}).status,'needs_departure_details');
 assert.equal(returnFlightChoice(trip,{items:[incomplete],manualDeparture:manual,now}).status,'flight_selected');
});
test('trusted departure airport remains usable without a segment ID',()=>{
 const noId={...item,extracted:{...item.extracted,from:'RUH',flightSegments:[{...segment,id:null}]}};
 const chosen=returnFlightChoice(trip,{items:[noId],manualDeparture:manual,now});
 assert.equal(chosen.status,'flight_selected');
 assert.equal(chosen.flight.segmentId,null);
 assert.equal(returnFlightChoice(trip,{items:[noId],manualDeparture:{...manual,airport:'RUH'},now}).status,'needs_departure_details');
});
