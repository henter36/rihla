// #605: wishlist visit-hours evidence and the find-a-time branch. Synthetic data only, no provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {initializeWishlistEvidence, wishlistEvidenceAccess, datesNeedingCheck, publicEvidence, validateWishlistPlacement, wishlistCandidate, validateEvidence, usableWindows} from '../server/wishlist-evidence.mjs';

const NOW = Date.parse('2026-12-18T08:00:00Z');
const DAY = 86400000;
const DATES = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'];
const regular = {status: 'unproven', kind: 'regular'};
const museum = {sourceKind: 'model_research', sourceRef: 'research:run-1#museum', version: 1, tripId: 'trip-1', checkedAt: '2026-12-18T07:55:00.000Z', timeZone: 'Europe/Madrid',
  windows: [{date: '2027-01-02', start: 600, end: 700}],
  days: {'2027-01-01': {status: 'closed', kind: 'holiday'}, '2027-01-02': {status: 'open', kind: 'regular'}, '2027-01-03': regular, '2027-01-04': regular}};
const trip = {id: 'trip-1', revision: 7, days: DATES.map((date, i) => ({id: 'd' + (i + 1), date, zone: 'Europe/Madrid'}))};
const wishlist = {tripId: 'trip-1', revision: 2, items: [
  {id: 'w1', title: 'متحف الاختبار', place: 'متحف الاختبار، مدريد', duration: 45, candidateId: null, note: null, addedAt: '2026-12-18T08:00:00.000Z', source: 'discovery'},
  {id: 'w2', title: 'مقهى', place: 'شارع الاختبار 1', duration: 30, candidateId: null, note: null, addedAt: '2026-12-18T08:05:00.000Z', source: 'manual'},
]};
function store() {
  const db = new DatabaseSync(':memory:');
  // A refresh now writes only against the actual saved list version and item.
  db.exec('CREATE TABLE owned_wishlists(owner_id TEXT,trip_id TEXT,revision INTEGER,body TEXT,PRIMARY KEY(owner_id,trip_id))');
  db.prepare('INSERT INTO owned_wishlists VALUES(?,?,?,?)').run('owner-1',wishlist.tripId,wishlist.revision,JSON.stringify(wishlist.items));
  initializeWishlistEvidence(db, true);
  return wishlistEvidenceAccess(db, 'owner-1', {owned: true});
}
const body = (id, extra = {}) => ({baseRevision: 7, wishlistRevision: 2, wishlistItemId: id, ...extra});
const run = (ev, input, refresh, extra = {}) => wishlistCandidate({trip, wishlist, evidence: ev, input, now: NOW, tripLocationConsent: true, refresh, ...extra});
const noSearch = () => assert.fail('no search');

test('evidence is internal, closed and bound to a trip; the public read drops internal fields', () => {
  assert.deepEqual(Object.keys(publicEvidence(validateEvidence(museum))), ['sourceKind', 'checkedAt', 'timeZone', 'windows']);
  assert.throws(() => validateEvidence({...museum, sourceKind: 'traveler'}), /EVIDENCE_INVALID/);
  assert.throws(() => validateEvidence({...museum, windows: [{date: '2027-01-02', start: 700, end: 600}]}), /EVIDENCE_INVALID/);
  assert.throws(() => validateEvidence({...museum, windows: [{date: '2027-01-03', start: 600, end: 700}]}), /EVIDENCE_INVALID/, 'a window needs a proven open day');
  const {tripId, ...noTrip} = museum;
  assert.throws(() => validateEvidence(noTrip), /EVIDENCE_INVALID/);
  assert.throws(() => validateEvidence({...museum, extra: 1}), /EVIDENCE_INVALID/);
});

test('14 days valid inclusive; 15 days stale for every date; another zone is stale', () => {
  const e = validateEvidence(museum);
  assert.deepEqual(datesNeedingCheck({...e, checkedAt: new Date(NOW - 14 * DAY).toISOString()}, ['2027-01-02'], NOW), []);
  assert.deepEqual(datesNeedingCheck({...e, checkedAt: new Date(NOW - 15 * DAY).toISOString()}, ['2027-01-02'], NOW), ['2027-01-02']);
  assert.deepEqual(datesNeedingCheck(e, ['2027-01-02'], NOW, 'Europe/Paris'), ['2027-01-02']);
  assert.deepEqual(datesNeedingCheck(e, ['2027-01-05'], NOW), ['2027-01-05'], 'a date the check did not cover');
});

test('a check counts for the 7-day window only if it ran inside it', () => {
  const at = iso => validateEvidence({...museum, checkedAt: iso});
  const eighth = Date.parse('2026-12-25T12:00:00Z'), seventh = Date.parse('2026-12-26T12:00:00Z');
  assert.deepEqual(datesNeedingCheck(at('2026-12-24T07:00:00.000Z'), ['2027-01-02'], eighth), []);
  assert.deepEqual(datesNeedingCheck(at('2026-12-25T07:00:00.000Z'), ['2027-01-02'], seventh), ['2027-01-02'], 'checked on day 8, now day 7');
  assert.deepEqual(datesNeedingCheck(at('2026-12-26T07:00:00.000Z'), ['2027-01-02'], seventh + 3600000), [], 'checked inside the window: not repeated per press');
});

test('an unknown-kind day keeps its hours out of placement', () => {
  const e = validateEvidence({...museum, days: {...museum.days, '2027-01-02': {status: 'open', kind: 'unknown'}}});
  assert.deepEqual(usableWindows(e, DATES), []);
  assert.deepEqual(usableWindows(validateEvidence(museum), DATES), [{date: '2027-01-02', start: 600, end: 700}]);
});

test('the request body is closed: no candidate, no client windows, consent only true', () => {
  assert.deepEqual(validateWishlistPlacement(body('w1')), {...body('w1'), locationConsent: false});
  for (const bad of [body('w1', {candidate: {}}), body('w1', {openingWindows: []}), body('w1', {locationConsent: false}), {...body('w1'), wishlistItemId: ''}, {...body('w1'), wishlistRevision: -1}]) {
    assert.throws(() => validateWishlistPlacement(bad), /PLACEMENT_INPUT_INVALID/);
  }
});

test('stored hours survive save and reopen: the same window comes back without a search', async () => {
  const ev = store();
  ev.write('trip-1', 'w1', museum);
  const r = await run(ev, body('w1'), noSearch);
  assert.equal(r.status, 'fresh');
  assert.deepEqual(r.candidate.openingWindows, [{date: '2027-01-02', start: 600, end: 700}]);
  assert.equal(r.candidate.duration, 45);
});

test('stale hours are refreshed once for every trip date; changed hours replace the old ones', async () => {
  const ev = store();
  ev.write('trip-1', 'w1', {...museum, checkedAt: new Date(NOW - 15 * DAY).toISOString()});
  const asked = [];
  const r = await run(ev, body('w1'), (item, dates, ctx) => {
    asked.push([dates, ctx.timeZone, ctx.tripId]);
    return {...museum, version: 2, checkedAt: new Date(NOW).toISOString(), windows: [{date: '2027-01-02', start: 630, end: 700}]};
  });
  assert.equal(r.status, 'refreshed');
  assert.deepEqual(asked, [[DATES, 'Europe/Madrid', 'trip-1']]);
  assert.deepEqual(r.candidate.openingWindows, [{date: '2027-01-02', start: 630, end: 700}]);
  assert.equal(ev.read('trip-1', 'w1').version, 2);
});

test('a failed refresh invents no time and keeps the wish', async () => {
  const ev = store();
  const r = await run(ev, body('w1'), () => { throw new Error('provider down'); });
  assert.deepEqual([r.status, r.candidate, r.item.id], ['refresh_failed', null, 'w1']);
  assert.equal(ev.read('trip-1', 'w1'), null);
});

test('without trip consent any wish asks first, whatever its source says', async () => {
  const ev = store();
  let calls = 0;
  const refresh = (item, dates, {locationConsent}) => { calls++; assert.equal(locationConsent, true); return {...museum, sourceRef: 'research:' + item.id}; };
  for (const id of ['w1', 'w2']) {
    const first = await run(ev, body(id), refresh, {tripLocationConsent: false});
    assert.deepEqual([first.status, first.candidate], ['consent_required', null]);
  }
  assert.equal(calls, 0);
  const second = await run(ev, body('w2', {locationConsent: true}), refresh, {tripLocationConsent: false});
  assert.deepEqual([second.status, calls], ['refreshed', 1]);
});

test('wrong trip or unknown item is 404 before any check; stale revisions are 409 with no refresh', async () => {
  const ev = store();
  await assert.rejects(run(ev, body('other'), noSearch), e => e.status === 404 && e.code === 'NOT_FOUND');
  await assert.rejects(wishlistCandidate({trip, wishlist: {...wishlist, tripId: 'trip-2'}, evidence: ev, input: body('w1'), now: NOW, tripLocationConsent: true, refresh: noSearch}), e => e.status === 404);
  await assert.rejects(run(ev, {...body('w1'), wishlistRevision: 1}, noSearch), e => e.status === 409 && e.code === 'STALE_REVISION');
  await assert.rejects(run(ev, {...body('w1'), baseRevision: 6}, noSearch), e => e.status === 409);
});

test('evidence is scoped to its owner and trip', () => {
  const db = new DatabaseSync(':memory:');
  initializeWishlistEvidence(db, true);
  const a = wishlistEvidenceAccess(db, 'owner-1', {owned: true});
  a.write('trip-1', 'w1', museum);
  assert.equal(wishlistEvidenceAccess(db, 'owner-2', {owned: true}).read('trip-1', 'w1'), null);
  assert.throws(() => a.write('trip-2', 'w1', museum), /EVIDENCE_INVALID/, 'evidence for one trip cannot be filed under another');
});


test('a malformed refresh context cannot replace the previous evidence or publish hours', async () => {
  const ev = store();
  const previous = {...museum, checkedAt: new Date(NOW - 15 * DAY).toISOString()};
  ev.write('trip-1', 'w1', previous);
  const refreshed = {...museum, checkedAt: new Date(NOW).toISOString(), version: 2};
  const missingDate = {...refreshed.days};
  delete missingDate['2027-01-04'];
  const unknown = Object.fromEntries(DATES.map(d => [d, regular]));
  for (const invalid of [
    {...refreshed, timeZone:'America/New_York'},
    {...refreshed, checkedAt:previous.checkedAt},
    {...refreshed, checkedAt:new Date(NOW + DAY).toISOString()},
    {...refreshed, tripId:'different-trip'},
    {...refreshed, days:missingDate},
    {...refreshed, days:{...refreshed.days, '2027-01-05':regular}},
    {...refreshed, days:unknown, windows:[]},
  ]) {
    const r = await run(ev, body('w1'), () => invalid);
    assert.deepEqual([r.status, r.candidate], ['refresh_failed', null]);
    assert.deepEqual(ev.read('trip-1', 'w1'), previous);
  }
  const r = await run(ev, body('w1'), () => refreshed);
  assert.equal(r.status, 'refreshed');
  assert.match(r.evidenceFingerprint, /^[a-f0-9]{64}$/);
});

test('the refresh completion clock allows evidence checked after the request began', async () => {
  const ev = store();
  const complete = NOW + 60000;
  const r = await run(ev, body('w1'), () => ({...museum, checkedAt:new Date(complete).toISOString()}), {clock:() => complete});
  assert.equal(r.status, 'refreshed');
});
