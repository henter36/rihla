// #476 (contract #477, owner-approved): the return plan confirms the stored ticket with one tap,
// asks the traveler to confirm the airport's place when it is unknown, and gives an explicit ground
// return that drops every flight field. Synthetic preview data; every request and reply is checked
// against the approved contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const rp = require('../mobile/ui/return-plan-model.cjs');
const {createReturnPlanPreview} = require('../mobile/ui/preview-return-plan.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const model = {revision: 2};
function flow() {
  const preview = createReturnPlanPreview(() => model);
  const sent = [];
  const step = choice => {
    const body = JSON.parse(JSON.stringify(rp.request(model, choice)));
    assertSchema('ReturnPlanPreviewRequest', body);
    sent.push(body);
    const out = preview(body);
    assertSchema('ReturnPlanPreview', out);
    return out;
  };
  return {step, sent};
}

test('the stored ticket is shown in the airport\'s local time and one tap sends exactly that departure', () => {
  const {step, sent} = flow();
  const first = step({});
  const review = rp.departureReview(first);
  assert.equal(review.text, 'من تذكرتك المحفوظة: IST · 5 يناير الساعة 02:00 بتوقيت المطار.');
  assert.match(review.note, /لا نعتمده قبل موافقتك، وليس تأكيدًا من الناقل/);
  assert.equal(first.status, 'needs_departure_details', 'not accepted until the traveler taps');
  step(rp.useTicket({}, review));
  assert.deepEqual(sent[1], {baseRevision: 2, ...first.departureReview && {bookingItemId: first.departureReview.bookingItemId, segmentId: first.departureReview.segmentId, manualDeparture: first.departureReview.manualDeparture}});
  assert.equal(rp.departureReview({departureReview: {...first.departureReview, reviewRequired: false}}), null);
  assert.equal(rp.departureReview({}), null, 'no review: the typed form stays');
});

test('an unknown airport place is chosen and confirmed by the traveler; candidates are only names', () => {
  const {step, sent} = flow();
  const review = rp.departureReview(step({}));
  const needs = step(rp.useTicket({}, review));
  assert.equal(needs.status, 'needs_destination');
  assert.equal(rp.airportCode(needs), 'IST');
  assert.deepEqual(rp.airportCandidates(needs).map(c => c.text), ['مطار اصطناعي للمعاينة (IST) · إسطنبول، TR']);
  assert.equal(rp.airportCity(needs), 'إسطنبول', 'the search starts from the candidates\' city');
  assert.equal(rp.view(needs, '2027-01-04').text, 'نعرف رحلتك من IST؛ بقي تحديد موقع المطار لنحسب الطريق إليه.', 'a known flight is never «no flight»');
  assert.equal(rp.airportCity({}), '');
  const choice = rp.airportChoice(rp.useTicket({}, review), needs, 'synthetic-airport-place');
  assert.deepEqual(choice.destination, {kind: 'selected_airport', placeId: 'synthetic-airport-place', airport: 'IST', terminal: null, confirm: true});
  const ready = step(choice);
  assert.equal(ready.status, 'ready_estimate');
  assert.equal(sent.at(-1).destination.confirm, true);
  assert.equal(rp.airportChoice({}, needs, ''), null, 'no place, no choice');
  assert.equal(rp.airportChoice({}, {}, 'p'), null, 'no airport code is guessed');
});

test('«لا رحلة طيران» is an explicit ground return: every flight field is dropped, no booking is touched', () => {
  const full = {bookingItemId: 'b1', segmentId: 's1', manualDeparture: {airport: 'IST', departureAt: '2027-01-05T02:00:00+03:00', zone: 'Europe/Istanbul'}, requestedAirportArrivalAt: '2027-01-04T23:00:00Z', origin: {kind: 'last_lodging'}, routeBufferMinutes: 30, destination: {kind: 'selected_airport', placeId: 'p', airport: 'IST', terminal: null, confirm: true}};
  const ground = rp.groundChoice(full);
  assert.deepEqual(ground, {origin: {kind: 'last_lodging'}, routeBufferMinutes: 30, returnKind: 'ground', destination: {kind: 'home_base'}});
  assertSchema('ReturnPlanPreviewRequest', rp.request(model, ground));
  assert.deepEqual(rp.groundChoice({destination: {kind: 'selected_place', placeId: 'next-city'}}).destination, {kind: 'selected_place', placeId: 'next-city'});
  const {step} = flow();
  assert.equal(step(ground).status, 'ready_estimate');
});

test('wiring: the flow offers the ticket, the airport search and the ground return through the model', () => {
  const screen = read('mobile/ui/screens/ReturnPlanFlow.js');
  assert.match(screen, /\{review&&<TicketReview review=\{review\} busy=\{busy\} onUse=\{\(\)=>run\(rp\.useTicket\(choice,review\)\)\}\/>\}/);
  assert.match(screen, /title="نعم، هذا موعد رحلتي"/);
  // StopSearch hands over {placeId, confirmed} (place-selection.selectPlace), not a bare id.
  assert.match(screen, /onPick=\{\(selection,name,address\)=>setPicked\(\{placeId:selection\.placeId,name,address\}\)\}/);
  assert.match(screen, /view\?\.ask==='destination'&&code&&<AirportPick/);
  assert.match(screen, /onPress=\{\(\)=>run\(rp\.groundChoice\(choice\)\)\}/);
  assert.doesNotMatch(screen, /manualDeparture:undefined,destination:\{kind:'home_base'\}/, 'the old ground request kept booking fields');
  assert.match(read('mobile/ui/AppShell.js'), /return \{preview:body=>source\.post\(`\/trips\/\$\{tripId\}\/return-plan-preview`,body\),search:query=>source\.post\('\/places\/preview',query\)\};/);
});
