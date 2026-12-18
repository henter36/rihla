// #605: the visit-hours check task and its strict reader. Synthetic results only, no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {visitHoursTaskDefinition, visitHoursInput, evidenceFromVisitHours} from '../server/visit-hours-task-definition.mjs';
import {initializeWishlistEvidence, wishlistEvidenceAccess, wishlistCandidate, datesNeedingCheck} from '../server/wishlist-evidence.mjs';

const NOW = Date.parse('2026-12-18T08:00:00Z');
const zone = 'Europe/Madrid';
const dates = ['2027-01-01', '2027-01-02'];
const src = {basis: 'source_reported', citations: [{url: 'https://museo.example/horario', quote: 'Horario: 10:00–11:40'}]};
const none = {basis: 'unknown', citations: []};
const result = (days, extra = {}) => ({schemaVersion: 1, place: {name: 'متحف الاختبار', address: 'مدريد', identity: src}, timeZone: zone, days, ...extra});
const read = (days, extra, opts = {}) => evidenceFromVisitHours(result(days, extra), {dates, timeZone: zone, runId: 'run-1', now: NOW, ...opts});

test('the task is versioned and strict, and its input carries only the place and dates', () => {
  const a = visitHoursTaskDefinition(), b = visitHoursTaskDefinition();
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.format.strict, true);
  assert.equal(a.format.schema.additionalProperties, false);
  assert.match(a.instructions, /لا تثبت توفر التذاكر/);
  assert.deepEqual(visitHoursInput({id: 'w1', title: 'متحف', place: 'مدريد', note: 'سري', candidateId: 'x'}, dates, zone), {place: {title: 'متحف', place: 'مدريد'}, timeZone: zone, dates});
});

test('a cited open day becomes a window; a cited closed day is verified with no window', () => {
  const e = read([
    {date: '2027-01-01', kind: 'holiday', status: 'closed', openingStart: null, openingEnd: null, hours: src},
    {date: '2027-01-02', kind: 'regular', status: 'open', openingStart: 600, openingEnd: 700, hours: src},
  ]);
  assert.deepEqual(e.windows, [{date: '2027-01-02', start: 600, end: 700}]);
  assert.deepEqual(e.verifiedDates, dates);
  assert.deepEqual(e.dayKinds, {'2027-01-01': 'holiday', '2027-01-02': 'regular'});
  assert.deepEqual([e.sourceKind, e.sourceRef, e.version, e.checkedAt], ['model_research', 'visit_hours:run-1', 1, '2026-12-18T08:00:00.000Z']);
  assert.deepEqual(datesNeedingCheck(e, dates, NOW), []);
});

test('an estimate, an uncited claim or unknown hours give no window and leave the date unverified', () => {
  const e = read([
    {date: '2027-01-01', kind: 'unknown', status: 'open', openingStart: 540, openingEnd: 1020, hours: {basis: 'model_estimate', citations: []}},
    {date: '2027-01-02', kind: 'regular', status: 'open', openingStart: 600, openingEnd: 700, hours: {basis: 'source_reported', citations: []}},
  ]);
  assert.deepEqual([e.windows, e.verifiedDates, e.dayKinds], [[], [], {'2027-01-02': 'regular'}]);
  assert.deepEqual(datesNeedingCheck(e, dates, NOW), ['2027-01-01'], 'unknown holiday status still needs a check');
});

test('a reversed or out-of-range window is dropped, not repaired', () => {
  const e = read([
    {date: '2027-01-01', kind: 'regular', status: 'open', openingStart: 700, openingEnd: 600, hours: src},
    {date: '2027-01-02', kind: 'regular', status: 'open', openingStart: 600, openingEnd: 1500, hours: src},
  ]);
  assert.deepEqual([e.windows, e.verifiedDates], [[], []]);
});

test('wrong shape, zone, dates or an unverified place identity are rejected whole', () => {
  const ok = d => ({date: d, kind: 'regular', status: 'unknown', openingStart: null, openingEnd: null, hours: none});
  assert.throws(() => read([ok('2027-01-01'), ok('2027-01-02')], {schemaVersion: 2}), /VISIT_HOURS_SHAPE/);
  assert.throws(() => read([ok('2027-01-01'), ok('2027-01-02')], {timeZone: 'Europe/Paris'}), /VISIT_HOURS_ZONE/);
  assert.throws(() => read([ok('2027-01-01')]), /VISIT_HOURS_DATES/);
  assert.throws(() => read([ok('2027-01-01'), ok('2027-01-01')]), /VISIT_HOURS_DATES/);
  assert.throws(() => read([ok('2027-01-01'), ok('2027-01-03')]), /VISIT_HOURS_DATES/);
  assert.throws(() => read([ok('2027-01-01'), ok('2027-01-02')], {place: {name: 'x', address: null, identity: {basis: 'model_estimate', citations: []}}}), /VISIT_HOURS_IDENTITY/);
});

test('a later check replaces the earlier one and bumps the version', () => {
  const day = (start, end) => [{date: '2027-01-01', kind: 'regular', status: 'unknown', openingStart: null, openingEnd: null, hours: none}, {date: '2027-01-02', kind: 'regular', status: 'open', openingStart: start, openingEnd: end, hours: src}];
  const first = read(day(600, 700));
  const second = read(day(630, 700), {}, {previous: first, runId: 'run-2'});
  assert.deepEqual([second.version, second.sourceRef, second.windows], [2, 'visit_hours:run-2', [{date: '2027-01-02', start: 630, end: 700}]]);
});

test('end to end with the find-a-time branch: one check covers every trip date (hours move to 10:30)', async () => {
  const db = new DatabaseSync(':memory:');
  initializeWishlistEvidence(db, true);
  const ev = wishlistEvidenceAccess(db, 'owner-1', {owned: true});
  const trip = {id: 'trip-1', revision: 7, days: dates.map((date, i) => ({id: 'd' + i, date}))};
  const wishlist = {revision: 2, items: [{id: 'w1', title: 'متحف الاختبار', place: 'مدريد', duration: 45, candidateId: null, source: 'discovery'}]};
  const asked = [];
  const refresh = (item, ds, {previous}) => {
    asked.push(ds);
    return evidenceFromVisitHours(result([
      {date: '2027-01-01', kind: 'holiday', status: 'closed', openingStart: null, openingEnd: null, hours: src},
      {date: '2027-01-02', kind: 'regular', status: 'open', openingStart: 630, openingEnd: 700, hours: src},
    ]), {dates: ds, timeZone: zone, runId: 'run-3', now: NOW, previous});
  };
  const input = {baseRevision: 7, wishlistRevision: 2, wishlistItemId: 'w1'};
  const r = await wishlistCandidate({trip, wishlist, evidence: ev, input, now: NOW, tripLocationConsent: true, refresh});
  assert.deepEqual([r.status, r.candidate.openingWindows, asked], ['refreshed', [{date: '2027-01-02', start: 630, end: 700}], [dates]]);
  const again = await wishlistCandidate({trip, wishlist, evidence: ev, input, now: NOW + 3600000, tripLocationConsent: true, refresh});
  assert.deepEqual([again.status, asked.length], ['fresh', 1], 'no new search on the next press');
});
