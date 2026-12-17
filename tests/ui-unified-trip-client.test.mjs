// The app side of the flexible-plan contract (#598, #600). Bodies are checked against the proposed
// schemas; the plan view is built from the contract's own examples.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {assertSchema} from './contract-response-check.mjs';
const require = createRequire(import.meta.url);
const tr = require('../mobile/ui/trip-request-model.cjs');
const uc = require('../mobile/ui/unified-trip-client.cjs');
const EX = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/unified-trip-flexible.json', import.meta.url), 'utf8'));

const NOW = Date.parse('2026-12-13T08:00:00Z');
const RID = '3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f';
const TRIP = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const ACCOUNT = {origin: 'الرياض', adults: 2, children: 1, ages: [7]};
const ids = {requestId: RID, authorizationRef: 'auth-ref-1'};
const base = d => tr.setField(tr.newRequest({id: 'trip-1', now: NOW}), 'destination', d);
const ready = (r, a = ACCOUNT) => tr.grantConsent(r, a, NOW);
const body = (r, a = ACCOUNT, extra = {}) => {
  const out = uc.toUnifiedRequest(ready(r, a), a, {...ids, ...extra});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assertSchema('UnifiedTripRequestProposed', out.body);
  return out.body;
};

test('destination only: a valid request with unknowns left unknown, never invented', () => {
  const b = body(base('إسبانيا'), null);
  assert.deepEqual(b.context.destination, {value: 'إسبانيا', source: 'typed'});
  assert.deepEqual(b.context.origin, {value: null, source: 'unknown'});
  assert.deepEqual(b.timing, {startDate: null, endDate: null, window: null, durationDays: null, season: null});
  assert.equal(b.context.timingSource, 'unknown');
  assert.deepEqual(b.context.party, {value: {adults: 1, children: 0, ages: []}, source: 'assumed'});
  assert.deepEqual([b.tripId, b.baseRevision, b.draftId], [null, null, null]);
});

test('account values keep their source; one age per child, unknown age null', () => {
  const b = body(tr.setField(base('إسبانيا'), 'children', 2));
  assert.deepEqual(b.context.origin, {value: 'الرياض', source: 'account'});
  assert.deepEqual(b.context.returnCity, b.context.origin);
  assert.deepEqual(b.context.party, {value: {adults: 2, children: 2, ages: [7, null]}, source: 'account'});
});

test('timing: one date, two dates, month and length, holiday window', () => {
  const at = w => body(tr.setField(base('إسبانيا'), 'when', w)).timing;
  assert.deepEqual(at({mode: 'dates', start: '2027-01-14'}), {startDate: '2027-01-14', endDate: null, window: null, durationDays: null, season: null});
  assert.deepEqual(at({mode: 'dates', start: '2027-01-14', end: '2027-01-19'}), {startDate: '2027-01-14', endDate: '2027-01-19', window: null, durationDays: 6, season: null});
  assert.deepEqual(at({mode: 'month', month: 'يناير', length: 'أسبوع'}), {startDate: null, endDate: null, window: null, durationDays: 7, season: 'يناير'});
  const h = at({mode: 'holiday', holiday: {id: 'mid', name: 'إجازة منتصف العام', days: 9}});
  assert.deepEqual(h, {startDate: null, endDate: null, window: {startDate: null, endDate: null, label: 'إجازة منتصف العام', source: 'holiday'}, durationDays: 9, season: null});
  // #614: a holiday with known bounds is still a window, never startDate/endDate.
  const mid = {id: 'mid', name: 'إجازة منتصف العام', days: 9};
  assert.deepEqual(at({mode: 'holiday', holiday: {...mid, start: '2027-01-10', end: '2027-01-18'}}),
    {startDate: null, endDate: null, window: {startDate: '2027-01-10', endDate: '2027-01-18', label: 'إجازة منتصف العام', source: 'holiday'}, durationDays: 9, season: null});
  assert.deepEqual(at({mode: 'holiday', holiday: {...mid, start: '2027-01-10'}}).window,
    {startDate: '2027-01-10', endDate: null, label: 'إجازة منتصف العام', source: 'holiday'});
  assert.deepEqual(at({mode: 'holiday', holiday: {...mid, end: '2027-01-18'}}).window,
    {startDate: null, endDate: '2027-01-18', label: 'إجازة منتصف العام', source: 'holiday'});
});

test('preferences, assistant messages, chosen places and a protected booking', () => {
  let r = tr.setField(tr.setField(base('إسبانيا'), 'pace', 'calm'), 'noCar', true);
  r = tr.applyAssistant(r, 'ما نحب الركض بين المدن', {fields: {}});
  r = tr.setPlaces(r, ['قصر الحمراء'], 'غرناطة', 'inspiration');
  r = tr.attachBooking(r, {id: 'B-1', city: 'غرناطة', from: 'الرياض', start: '2026-12-20', end: '2026-12-25', adults: 2, children: 1});
  const b = body(r);
  assert.deepEqual(b.context.preferences, {pace: 'calm', noCar: true, budget: null});
  assert.deepEqual(b.context.messages.map(m => m.text), ['ما نحب الركض بين المدن', 'أماكن اخترتها: قصر الحمراء']);
  assert.deepEqual(b.context.selectedPlaceRefs, [], 'no invented place ids');
  assert.deepEqual(b.context.protectedBookingRefs, ['B-1']);
  assert.equal(b.context.timingSource, 'booking');
});

test('no consent, no body; an update carries trip id and revision together', () => {
  const r = base('إسبانيا');
  assert.equal(uc.toUnifiedRequest(r, ACCOUNT, ids).ok, false);
  assert.equal(uc.toUnifiedRequest(ready(r), ACCOUNT, {requestId: RID, authorizationRef: ''}).ok, false);
  const b = body(r, ACCOUNT, {tripId: TRIP, baseRevision: 2});
  assert.deepEqual([b.tripId, b.baseRevision], [TRIP, 2]);
  assert.throws(() => uc.toUnifiedRequest(ready(r), ACCOUNT, {...ids, tripId: TRIP}), /معًا/);
});

test('the contract example request has the same shape this client builds', () => {
  assertSchema('UnifiedTripRequestProposed', EX.request);
  assert.deepEqual(Object.keys(body(base('إسبانيا'), null)).sort((a, b) => a.localeCompare(b)), Object.keys(EX.request).sort((a, b) => a.localeCompare(b)));
});

test('flexible plan view from the contract example: route and nights, unknown costs said, no dates', () => {
  const v = uc.flexiblePlanView(EX.flexible);
  assert.deepEqual(v.route, ['مدريد · 3 ليالٍ', 'غرناطة · ليلتان']);
  assert.equal(v.length, '6 أيام مقترحة');
  assert.equal(v.nights, '5 ليالٍ');
  assert.equal(v.cost, null, 'no estimate is not zero');
  assert.equal(v.unknown, 'غير مشمول في التقدير: الوصول، المبيت، التنقل، الأنشطة');
  assert.match(v.note, /لا تواريخ ولا توفر/);
  assert.equal(uc.flexiblePlanView({kind: 'dated'}), null);
});

test('flexible plan view: experiences under their city, period and a cost with its basis', () => {
  const outcome = structuredClone(EX.flexible);
  outcome.sources = [{id: 's1'}];
  outcome.plan.experiences = [{title: 'قصر الحمراء', stopId: 'g', reason: 'أبرز معالم غرناطة', sourceIds: ['s1']}];
  outcome.plan.suggestedPeriod = 'منتصف يناير';
  outcome.plan.estimatedCost = {min: 20000, max: 26000, currency: 'SAR', unit: 'party', basis: 'عائلة من 3 من الرياض'};
  outcome.plan.stops[1].suggestedNights = null;
  const v = uc.flexiblePlanView(outcome);
  assert.deepEqual(v.stops[1].experiences, [{title: 'قصر الحمراء', reason: 'أبرز معالم غرناطة', sourced: true}]);
  assert.equal(v.stops[1].nights, 'الليالي غير محددة');
  assert.equal(v.nights, null, 'no total when a stop has no nights');
  assert.equal(v.period, 'أنسب فترة: منتصف يناير');
  assert.deepEqual(v.cost, {text: 'نحو 20,000 – 26,000 ر.س للمجموعة', basis: 'أساس التقدير: عائلة من 3 من الرياض'});
});
