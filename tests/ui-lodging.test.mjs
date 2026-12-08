// #308: multi-lodging in the new traveler UI, against the #307 contract.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema, assertCurrentResponse} from './contract-response-check.mjs';
import {previewLodgingPlan} from '../server/lodging-plan.mjs';
const require = createRequire(import.meta.url);
const lm = require('../mobile/ui/lodging-model.cjs');
const {createLodgingPreview} = require('../mobile/ui/preview-lodging.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sample = () => JSON.parse(read('contracts/examples/current/trip-model.json'));
const now = Date.parse('2027-01-01T00:00:00Z'), dates = ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05'];
// The server's own trip shape (same as tests/lodging-plan.test.mjs); the form only needs id, date and revision.
const serverTrip = () => ({id: 'lodging-trip', revision: 1, routes: [], days: dates.map((date, i) => ({id: 'd' + (i + 1), date, zone: 'Europe/Madrid', start: 480, end: 1140,
  startPlace: i === 0 ? 'Airport' : 'Old-base', endPlace: i === 3 ? 'Airport' : 'Old-base', mode: 'walk', activities: [{id: 'visit-' + i, title: 'Visit ' + i, place: 'Visit-' + i, start: 720, duration: 30}]}))});

test('form starts with one stay over every night, or with the saved plan', () => {
  const trip = serverTrip();
  const stays = lm.initialStays(trip);
  assert.deepEqual(stays.map(s => [s.checkInDate, s.checkOutDate, s.name]), [[dates[0], dates[3], '']]);
  assert.equal(lm.formView(trip, stays).total, '3 ليالٍ');
  const saved = {...trip, lodgingPlan: {status: 'user_planned', stays: [{id: 'stay-1', name: 'Hotel A', place: 'Hotel-A', checkInDate: dates[0], checkOutDate: dates[3], checkInMinute: 900, checkOutMinute: null}]}};
  assert.deepEqual(lm.initialStays(saved).map(s => [s.name, s.checkInTime, s.checkOutTime]), [['Hotel A', '15:00', '']]);
  assert.deepEqual(lm.initialStays({...trip, days: trip.days.slice(0, 1)}), []);
  assert.equal(lm.summary({...trip, days: trip.days.slice(0, 1)}), null);
});

test('mail lodging confirmations fill their nights; uncovered nights stay blank for the traveler', () => {
  const trip = serverTrip();
  const stays = lm.initialStays(trip, [{title: 'Hotel Sol', startDate: dates[1], endDate: '2027-01-09'}, {title: 'Overlap', startDate: dates[2], endDate: dates[3]}, {title: 'Elsewhere', startDate: '2026-05-01', endDate: '2026-05-03'}]);
  assert.deepEqual(stays.map(s => [s.checkInDate, s.checkOutDate, s.name, s.fromMail]), [[dates[0], dates[1], '', false], [dates[1], dates[3], 'Hotel Sol', true]]);
  assert.equal(lm.formView(trip, stays).stays[1].fromMail, 'من حجز في بريدك — راجع الاسم');
  assert.equal(lm.setField(stays, 1, 'name', 'X')[1].fromMail, false);
});

test('split at a night and merge back; only nights strictly inside a stay', () => {
  const trip = serverTrip();
  let stays = lm.initialStays(trip);
  assert.deepEqual(lm.splitDates(trip, stays[0]).map(d => d.date), [dates[1], dates[2]]);
  stays = lm.split(stays, 0, dates[2]);
  assert.deepEqual(stays.map(s => [s.id, s.checkInDate, s.checkOutDate]), [['stay-1', dates[0], dates[2]], ['stay-2', dates[2], dates[3]]]);
  assert.equal(lm.split(stays, 1, dates[3]), stays, 'the last morning is not a night');
  assert.deepEqual(lm.formView(trip, stays).stays.map(v => [v.title, v.nights, v.canMerge]), [['الإقامة 1', 'ليلتان', true], ['الإقامة 2', 'ليلة واحدة', false]]);
  assert.deepEqual(lm.merge(stays, 0).map(s => [s.checkInDate, s.checkOutDate]), [[dates[0], dates[3]]]);
});

test('check builds the documented body, and the server accepts it as is', () => {
  const trip = serverTrip();
  let stays = lm.split(lm.initialStays(trip), 0, dates[2]);
  assert.match(lm.check(trip, stays).error, /اكتب اسم المكان في الإقامة 1/);
  stays = lm.pickPlace(stays, 0, 'Hotel A');
  stays = lm.setField(stays, 1, 'name', 'Hotel B');
  stays = lm.setField(stays, 0, 'checkInTime', '15:00');
  stays = lm.setField(stays, 0, 'checkOutTime', '09:00');
  stays = lm.setField(stays, 1, 'checkInTime', '9:10');
  assert.match(lm.check(trip, stays).error, /يجب أن يسبق الدخول/);
  stays = lm.setField(stays, 1, 'checkInTime', '16:00');
  const {body} = lm.check(trip, stays);
  assertSchema('LodgingPreviewRequest', body);
  assert.deepEqual(body.stays.map(s => [s.name, s.place, s.checkInMinute, s.checkOutMinute]), [['Hotel A', 'Hotel A', 900, 540], ['Hotel B', 'Hotel B', 960, null]]);
  const preview = previewLodgingPlan(trip, body, {now});
  assert.equal(preview.status, 'lodging_plan_preview');
  assertCurrentResponse('lodgingPreview', 200, preview);
  const view = lm.previewView(preview);
  assert.equal(view.canAccept, true);
  assert.deepEqual(view.days.map(d => d.after), ['تبدأ من Airport وتنتهي في Hotel A', 'تبدأ وتنتهي في Hotel A', 'تبدأ من Hotel A وتنتهي في Hotel B', 'تبدأ وتنتهي في Hotel B']);
  assert.ok(view.days[0].slots[0].startsWith('تسجيل دخول مخطط — Hotel A'));
  assert.match(view.note, /وليست حجزًا/);
});

test('invalid input is refused in the form, not sent', () => {
  const trip = serverTrip();
  const one = lm.pickPlace(lm.initialStays(trip), 0, 'Hotel A');
  assert.match(lm.check(trip, lm.setField(one, 0, 'checkInTime', '25:00')).error, /ينتهي ربعه قبل منتصف الليل/);
  assert.match(lm.check(trip, lm.setField(one, 0, 'checkInTime', '23:50')).error, /ينتهي ربعه قبل منتصف الليل/, 'a 15-minute slot must fit the day');
  assert.match(lm.check(trip, [{...one[0], checkOutDate: dates[2]}]).error, /لكل الليالي/);
  assert.match(lm.check(trip, [{...one[0], checkInDate: dates[1]}]).error, /دون فجوة/);
  assert.match(lm.check(trip, lm.setField(one, 0, 'name', 'x'.repeat(201))).error, /طويل/);
  assert.equal(lm.parseTime(''), null);
  assert.equal(lm.parseTime('7:05'), 425);
});

test('preview mock: review, approve, then the day says where it starts and ends', async () => {
  let model = sample();
  const mock = createLodgingPreview(() => model, m => {model = m;});
  assert.deepEqual(lm.summary(model), {empty: true, title: 'المبيت', text: 'لم تحدد أين تبيت بعد. حدده ليبدأ كل يوم وينتهي من مكانه.', cta: 'حدد المبيت'});
  assert.equal(lm.dayLine(model, 'd1'), null);
  let stays = lm.split(lm.initialStays(model), 0, model.days[1].date);
  stays = lm.pickPlace(lm.pickPlace(stays, 0, 'فندق السلطان'), 1, 'فندق البوسفور');
  const {body} = lm.check(model, stays);
  const preview = mock.post('/trips/trip-ist/lodging-preview', body);
  assertCurrentResponse('lodgingPreview', 200, preview);
  const accept = lm.acceptBody(model, preview);
  assertSchema('ChangeAcceptance', accept);
  assert.throws(() => mock.post('/trips/trip-ist/lodging-accept', {...accept, baseRevision: 0}), {code: 'LODGING_PREVIEW_STALE'});
  const saved = mock.post('/trips/trip-ist/lodging-accept', accept);
  assert.equal(saved.providerMutation, false);
  assert.equal(model.revision, 3);
  assert.deepEqual(lm.summary(model).lines, ['فندق السلطان · ليلة واحدة (19 ديسمبر ← 20 ديسمبر)', 'فندق البوسفور · ليلة واحدة (20 ديسمبر ← 21 ديسمبر)']);
  assert.equal(lm.summary(model).cta, 'عدّل المبيت');
  assert.deepEqual(['d1', 'd2', 'd3'].map(d => lm.dayLine(model, d)), ['تبدأ من الفندق وتنتهي في فندق السلطان', 'تبدأ من فندق السلطان وتنتهي في فندق البوسفور', 'تبدأ وتنتهي في فندق البوسفور'], 'departure day ends at the last stay (owner, #383)');
  // Same plan again: nothing to approve.
  const again = mock.post('/trips/trip-ist/lodging-preview', lm.check(model, lm.initialStays(model)).body);
  assert.equal(lm.previewView(again).unchanged, true);
  assert.equal(lm.acceptBody(model, again), null);
});

test('blocking issues stop approval; errors read in Arabic', () => {
  const view = lm.previewView({status: 'lodging_plan_conflict', canAccept: false, affectedDays: [], days: [], issues: [{day: 'd1', code: 'OVERLAP', blocking: true}, {day: 'd1', code: 'ROUTE_UNVERIFIED', blocking: false}]});
  assert.equal(view.canAccept, false);
  assert.deepEqual(view.issues.map(i => i.text), ['يتداخل موعد الدخول أو الخروج مع نشاط في هذا اليوم.']);
  assert.equal(lm.lodgingError({code: 'LODGING_FUTURE_TRIP_REQUIRED'}), 'لا يمكن تغيير المبيت بعد بدء الرحلة.');
  assert.equal(lm.lodgingError({status: 404}), 'تغيير المبيت غير متاح من الخادم بعد.');
  assert.equal(lm.lodgingError({status: 500}), 'تعذر حفظ المبيت.');
});

test('wiring: the program opens the lodging flow on the documented endpoints; offline cannot', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.ok(shell.includes('`/trips/${tripId}/lodging-preview`') && shell.includes('`/trips/${tripId}/lodging-accept`'));
  assert.match(shell, /lodgingProps\(program\.model,[^\n]*,!offline&&openSheet\)/);
  assert.match(shell, /onLodging:open\?\(\)=>open\(\{kind:'lodging'\}\):null/);
  assert.match(shell, /return <LodgingFlow model=\{program\.model\}/);
  const day = read('mobile/ui/screens/DayScreen.js');
  assert.match(day, /lodgingLine\?\?/);
  const flow = read('mobile/ui/screens/LodgingFlow.js');
  assert.match(flow, /لا تحجز شيئًا/);
  assert.ok(!/LodgingWorkspace|lodging-form/.test(shell + flow), 'the new UI does not depend on the old screens');
});
