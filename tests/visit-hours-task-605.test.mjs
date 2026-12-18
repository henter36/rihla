// #605: the visit-hours check task and its strict reader. Synthetic results only, no provider call.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {visitHoursTaskDefinition, visitHoursInput, evidenceFromVisitHours} from '../server/visit-hours-task-definition.mjs';
import {initializeWishlistEvidence, wishlistEvidenceAccess, wishlistCandidate} from '../server/wishlist-evidence.mjs';

const NOW = Date.parse('2026-12-18T08:00:00Z');
const zone = 'Europe/Madrid';
const dates = ['2027-01-01', '2027-01-02'];
const item = {id: 'w1', title: 'Museo de Prueba', place: 'Museo de Prueba, Calle Mayor, Madrid', duration: 45, candidateId: null, note: 'private', source: 'discovery'};
const src = {basis: 'source_reported', citations: [{url: 'https://museo.example/horario', quote: 'Horario: 10:00–11:40'}]};
const none = {basis: 'unknown', citations: []};
const place = {name: 'Museo de Prueba', address: 'Calle Mayor 1, Madrid', identity: src};
const day = (date, extra) => ({date, kind: 'regular', kindBasis: src, status: 'unknown', openingStart: null, openingEnd: null, hours: none, ...extra});
const open = (date, s, e, extra = {}) => day(date, {status: 'open', openingStart: s, openingEnd: e, hours: src, ...extra});
const result = (days, extra = {}) => ({schemaVersion: 1, place, timeZone: zone, days, ...extra});
const opts = (o = {}) => ({item, dates, timeZone: zone, tripId: 'trip-1', runId: 'run-1', now: NOW, ...o});
const read = (days, extra, o) => evidenceFromVisitHours(result(days, extra), opts(o));
const good = () => [day('2027-01-01', {kind: 'holiday', status: 'closed', hours: src}), open('2027-01-02', 600, 700)];

test('the task is versioned and strict; its input carries the place, zone and dates only', () => {
  const a = visitHoursTaskDefinition(), b = visitHoursTaskDefinition();
  assert.equal(a.fingerprint, b.fingerprint);
  assert.equal(a.version, 3);
  assert.equal(a.format.strict, true);
  assert.match(a.instructions, /لا تثبت توفر التذاكر/);
  assert.deepEqual(visitHoursInput(item, dates, zone), {place: {title: item.title, place: item.place}, timeZone: zone, dates});
});

test('a cited open day becomes a window; a cited closed day is proven with no window', () => {
  const e = read(good());
  assert.deepEqual(e.windows, [{date: '2027-01-02', start: 600, end: 700}]);
  assert.deepEqual(e.days, {'2027-01-01': {status: 'closed', kind: 'holiday'}, '2027-01-02': {status: 'open', kind: 'regular'}});
  assert.deepEqual([e.sourceKind, e.sourceRef, e.version, e.tripId], ['model_research', 'visit_hours:run-1', 1, 'trip-1']);
});

test('a day kind counts only with its own citation', () => {
  const e = read([day('2027-01-01', {kind: 'holiday', kindBasis: none, status: 'closed', hours: src}), open('2027-01-02', 600, 700, {kindBasis: {basis: 'model_estimate', citations: []}})]);
  assert.deepEqual(e.days, {'2027-01-01': {status: 'closed', kind: 'unknown'}, '2027-01-02': {status: 'open', kind: 'unknown'}});
});

test('an estimate, an uncited claim or a reversed window leaves the day unproven', () => {
  const e = read([open('2027-01-01', 700, 600), open('2027-01-02', 600, 700)]);
  assert.deepEqual(e.days['2027-01-01'].status, 'unproven');
  assert.throws(() => read([open('2027-01-01', 540, 1020, {hours: {basis: 'model_estimate', citations: []}}), open('2027-01-02', 600, 700, {hours: {basis: 'source_reported', citations: []}})]), /VISIT_HOURS_UNPROVEN/);
});

test('nothing proven at all is a failed check, not an empty success', () => {
  assert.throws(() => read([day('2027-01-01'), day('2027-01-02')]), /VISIT_HOURS_UNPROVEN/);
});

test('a same-name place elsewhere, a missing address or an unverified identity is rejected', () => {
  assert.throws(() => read(good(), {place: {name: 'Museo de Prueba', address: 'Plaza Mayor 3, Toledo', identity: src}}), /VISIT_HOURS_IDENTITY/);
  assert.throws(() => read(good(), {place: {name: 'Other Museum', address: 'Calle Mayor 1, Madrid', identity: src}}), /VISIT_HOURS_IDENTITY/);
  assert.throws(() => read(good(), {place: {name: 'Museo de Prueba', address: null, identity: src}}), /VISIT_HOURS_IDENTITY/);
  assert.throws(() => read(good(), {place: {...place, identity: {basis: 'model_estimate', citations: []}}}), /VISIT_HOURS_IDENTITY/);
});

test('the result shape is closed: no extra field, a name, and valid https links only', () => {
  assert.throws(() => read(good(), {extra: 1}), /VISIT_HOURS_SHAPE/);
  assert.throws(() => read(good(), {place: {address: 'Calle Mayor 1, Madrid', identity: src}}), /VISIT_HOURS_SHAPE/);
  assert.throws(() => read(good(), {place: {...place, extra: 1}}), /VISIT_HOURS_SHAPE/);
  for (const url of ['https://?', 'http://museo.example/h', 'https://localhost/h', 'ftp://museo.example/h']) {
    const bad = {basis: 'source_reported', citations: [{url, quote: 'x'}]};
    assert.throws(() => read([day('2027-01-01'), open('2027-01-02', 600, 700, {hours: bad})]), /VISIT_HOURS_SHAPE/, url);
  }
});

test('wrong zone or date set is rejected whole', () => {
  assert.throws(() => read(good(), {timeZone: 'Europe/Paris'}), /VISIT_HOURS_ZONE/);
  assert.throws(() => read([good()[0]]), /VISIT_HOURS_DATES/);
  assert.throws(() => read([good()[0], good()[0]]), /VISIT_HOURS_DATES/);
  assert.throws(() => read([good()[0], open('2027-01-03', 600, 700)]), /VISIT_HOURS_DATES/);
});

test('end to end: one check covers every trip date, hours move to 10:30, no new search on the next press', async () => {
  const db = new DatabaseSync(':memory:');
  initializeWishlistEvidence(db, true);
  const ev = wishlistEvidenceAccess(db, 'owner-1', {owned: true});
  const trip = {id: 'trip-1', revision: 7, days: dates.map((date, i) => ({id: 'd' + i, date, zone}))};
  const wishlist = {tripId: 'trip-1', revision: 2, items: [item]};
  // Refresh completion is bound to the actual persisted wishlist revision.
  db.exec('CREATE TABLE owned_wishlists(owner_id TEXT,trip_id TEXT,revision INTEGER,body TEXT)');
  db.prepare('INSERT INTO owned_wishlists VALUES(?,?,?,?)').run('owner-1',wishlist.tripId,wishlist.revision,JSON.stringify(wishlist.items));
  const asked = [];
  const refresh = (it, ds, ctx) => {
    asked.push(ds);
    return evidenceFromVisitHours(result([good()[0], open('2027-01-02', 630, 700)]), {item: it, dates: ds, timeZone: ctx.timeZone, tripId: ctx.tripId, runId: 'run-3', now: NOW, previous: ctx.previous});
  };
  const input = {baseRevision: 7, wishlistRevision: 2, wishlistItemId: 'w1'};
  const r = await wishlistCandidate({trip, wishlist, evidence: ev, input, now: NOW, tripLocationConsent: true, refresh});
  assert.deepEqual([r.status, r.candidate.openingWindows, asked], ['refreshed', [{date: '2027-01-02', start: 630, end: 700}], [dates]]);
  const again = await wishlistCandidate({trip, wishlist, evidence: ev, input, now: NOW + 3600000, tripLocationConsent: true, refresh});
  assert.deepEqual([again.status, asked.length], ['fresh', 1]);
});


test('same name and city are insufficient when the saved address differs', () => {
  const saved = { ...item, place: 'Museo de Prueba, Calle Mayor 1, Madrid' };
  for (const address of ['Calle Mayor 11, Madrid', '99 Beta Road, Madrid', 'Calle Otra 1, Madrid']) {
    assert.throws(() => read(good(), {place: {...place, address}}, {item:saved}), /VISIT_HOURS_IDENTITY/, address);
  }
  assert.throws(() => read(good(), {}, {item:{...item, place:'Museo de Prueba, Madrid'}}), /VISIT_HOURS_IDENTITY/);
  assert.equal(read(good(), {}, {item:saved}).windows[0].start, 600);
  assert.equal(read(good(), {place:{...place, address:'Calle Mayor 1, Madrid, España'}}, {item:saved}).windows[0].start, 600);
});
