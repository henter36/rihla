import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const rp = require('../mobile/ui/return-plan-model.cjs');
const {createReturnPlanPreview} = require('../mobile/ui/preview-return-plan.cjs');

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ex = n => JSON.parse(read(`contracts/examples/proposed/${n}.json`));
const model = {revision: 3, days: [{id: 'd1', date: '2027-01-03'}, {id: 'd2', date: '2027-01-04'}]};

test('ready estimate: leave time and airport arrival in local time; a flight after midnight shows its date', () => {
  const v = rp.view(ex('return-plan-preview'), '2027-01-04');
  assert.equal(v.state, 'ready_estimate');
  assert.equal(v.text, 'اخرج من الفندق الأخير الساعة 21:55 لتصل 23:00.');
  assert.equal(v.flight.text, 'إسطنبول إلى الرياض · IST · الإقلاع 02:00 (5 يناير)');
  assert.equal(v.origin, 'الفندق الأخير (آخر إقامة خططتها)');
  assert.deepEqual(v.options.map(o => o.text), ['سيارة · 50 دقيقة · تصل 22:45']);
  assert.match(v.options[0].retrieved, /^حُسب الطريق 09:00 \(3 يناير\)/);
  assert.deepEqual(v.buffers.map(b => b.text), ['180 دقيقة قبل الإقلاع في المطار', '15 دقيقة احتياط للطريق']);
  assert.ok(v.buffers.every(b => b.source.startsWith('اقتراح يمكنك ضبطه')));
  assert.match(v.disclaimer, /ليس تأكيدًا من المطار أو الناقل، ولا حجزًا/);
});

test('missing departure is asked for, never guessed; ground return has no airport', () => {
  const needs = rp.view(ex('return-plan-needs-departure'), '2027-01-04');
  assert.equal(needs.ask, 'departure');
  assert.match(needs.text, /حدده كما في تذكرتك؛ لا نخمنه/);
  const ground = rp.view(ex('return-plan-ground'), '2027-01-04');
  assert.equal(ground.text, 'اخرج من الفندق الأخير الساعة 10:00.');
  assert.equal(ground.flight, null);
  assert.equal(rp.view({...ex('return-plan-needs-departure'), status: 'needs_destination', flight: null}, '2027-01-04').text, 'إلى أين تعود؟ لا نفترض أن عندك رحلة طيران.');
});

test('a typed ticket time becomes RFC3339 in the departure zone, daylight saving included', () => {
  assert.deepEqual(rp.manualDeparture({airport: ' ist ', date: '2027-01-05', time: '2:00'}, 'Europe/Istanbul'), {value: {airport: 'IST', departureAt: '2027-01-05T02:00:00+03:00', zone: 'Europe/Istanbul'}});
  assert.equal(rp.zonedIso('2027-07-01', '09:30', 'Europe/Madrid'), '2027-07-01T09:30:00+02:00');
  assert.equal(rp.zonedIso('2027-01-15', '09:30', 'Europe/Madrid'), '2027-01-15T09:30:00+01:00');
  assert.equal(rp.zonedIso('2027-01-15', '23:10', 'America/New_York'), '2027-01-15T23:10:00-05:00');
  assert.match(rp.manualDeparture({airport: 'IS', date: '2027-01-05', time: '02:00'}, 'Europe/Istanbul').error, /ثلاثة أحرف/);
  assert.match(rp.manualDeparture({airport: 'IST', date: '2027-01-05', time: '25:00'}, 'Europe/Istanbul').error, /اختر وقت الإقلاع/);
  assert.match(rp.manualDeparture({airport: 'IST', date: '', time: '02:00'}, 'Europe/Istanbul').error, /يوم الإقلاع/);
  const body = rp.request(model, {manualDeparture: rp.manualDeparture({airport: 'IST', date: '2027-01-05', time: '02:00'}, 'Europe/Istanbul').value});
  assertSchema('ReturnPlanPreviewRequest', body);
  assertSchema('ReturnPlanPreviewRequest', rp.request(model, {destination: {kind: 'home_base'}}));
  assertSchema('ReturnPlanPreviewRequest', rp.request(model, {origin: {kind: 'current_location', locationConsent: true, latitude: 41.0, longitude: 28.9}}));
});

test('a suggested buffer can be adjusted; a documented policy cannot be reduced', () => {
  const p = ex('return-plan-preview');
  assert.deepEqual(rp.adjust({}, p, 'route', 15), {routeBufferMinutes: 30});
  assert.deepEqual(rp.adjust({}, p, 'route', -30), {routeBufferMinutes: 0});
  assert.deepEqual(rp.adjust({}, p, 'airport', -15), {requestedAirportArrivalAt: '2027-01-04T20:15:00Z'});
  const policy = {...p, buffers: [{kind: 'airport', minutes: 120, source: 'policy', adjustable: false, basis: 'سياسة المطار'}]};
  assert.equal(rp.adjust({}, policy, 'airport', -15), null);
  assert.equal(rp.view(policy, '2027-01-04').buffers[0].source, 'سياسة موثقة: سياسة المطار');
});

test('preview mock: asks first, then estimates from the typed ticket; buffers move the leave time; stale revision refused', () => {
  const preview = createReturnPlanPreview(() => model);
  const first = preview(rp.request(model));
  assertSchema('ReturnPlanPreview', first);
  assert.equal(first.status, 'needs_departure_details');
  const manual = rp.manualDeparture({airport: 'IST', date: '2027-01-05', time: '02:00'}, 'Europe/Istanbul').value;
  const ready = preview(rp.request(model, {manualDeparture: manual}));
  assertSchema('ReturnPlanPreview', ready);
  assert.equal(ready.flight.evidence, 'traveler_reported');
  const late = preview(rp.request(model, {manualDeparture: rp.manualDeparture({airport: 'IST', date: '2026-12-22', time: '02:00'}, 'Europe/Istanbul').value}));
  assert.equal(rp.view(late, '2026-12-21').text, 'اخرج من الفندق الأخير الساعة 21:55 لتصل 23:00.', 'the estimate follows the typed ticket date');
  assert.equal(ready.saved, false);
  assert.equal(ready.bookingExecuted, false);
  const more = preview(rp.request(model, rp.adjust({manualDeparture: manual}, ready, 'route', 15)));
  assert.equal(rp.view(more, '2027-01-04').text, 'اخرج من الفندق الأخير الساعة 21:40 لتصل 23:00.');
  const earlier = preview(rp.request(model, rp.adjust({manualDeparture: manual}, ready, 'airport', 30)));
  assert.equal(rp.view(earlier, '2027-01-04').text, 'اخرج من الفندق الأخير الساعة 21:25 لتصل 22:30.');
  assert.equal(preview(rp.request(model, {destination: {kind: 'home_base'}})).flight, null);
  assert.throws(() => preview({baseRevision: 2}), {status: 409});
});

test('only the departure day offers it; errors explain; the screen never saves, moves or books', () => {
  assert.equal(rp.isDepartureDay(model, 'd2'), true);
  assert.equal(rp.isDepartureDay(model, 'd1'), false);
  assert.equal(rp.errorText({status: 404, code: 'مسار غير موجود'}), 'خطة العودة غير متاحة بعد في هذا الخادم.');
  assert.match(rp.errorText({status: 409}), /أعد فتح خطة العودة/);
  const flow = read('mobile/ui/screens/ReturnPlanFlow.js'), shell = read('mobile/ui/AppShell.js');
  assert.doesNotMatch(flow, /accept|approve|onDone/);
  assert.match(flow, /<LocationCapture purpose="active"/);
  assert.match(shell, /onReturnPlan:open&&rpm\.isDepartureDay\(model,dayId\)/);
  assert.match(shell, /preview:body=>source\.post\(`\/trips\/\$\{tripId\}\/return-plan-preview`,body\)/);
});
