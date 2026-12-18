// #605: route-approve from a wishlist item in one transaction, with a receipt. Synthetic, no provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteReviews, routeReviewTemplate} from '../server/route-review.mjs';
import {openOwnedStore} from '../server/owned-store.mjs';
import {approveFromWishlist, validateRouteApproveWishlist, receiptExpiry} from '../server/wishlist-approve.mjs';
import {validateAgainst} from './helpers/contract-schema.mjs';
import {wishlistEvidenceFingerprint} from '../server/wishlist-evidence.mjs';

const now = Date.parse('2026-12-18T08:00:00Z');
const day = (n, activities) => ({id: 'd' + n, date: '2027-01-0' + n, zone: 'Europe/Madrid', start: 540, end: 1140, startPlace: 'Base', endPlace: 'Base', mode: 'walk', activities});
const fixed = {id: 'fixed-1', title: 'موعد محمي', place: 'مكان الموعد', start: 870, duration: 60, fixed: true};
const initial = () => ({id: 'trip-605', revision: 1, days: [day(1, []), day(2, [fixed])], routes: []});
const evidence = {sourceKind: 'model_research', sourceRef: 'visit_hours:run-1', version: 1, tripId: 'trip-605', checkedAt: '2026-12-18T07:00:00.000Z', timeZone: 'Europe/Madrid',
  windows: [{date: '2027-01-02', start: 600, end: 700}], days: {'2027-01-01': {status: 'closed', kind: 'holiday'}, '2027-01-02': {status: 'open', kind: 'regular'}}};
const walk = {status: 'provider_response', source: 'Google Maps', durationMinutes: 10};
const UUID = 'c260edef-c136-44fd-83ae-24e6f2ae2161';

async function setup(t) {
  const store = openOwnedStore(':memory:', {ownerId: 'owner_A', clock: () => now});
  t.after(() => store.close());
  store.create(initial());
  const list = store.addWishlistItem('trip-605', {baseRevision: 0, item: {title: 'متحف الاختبار', place: 'متحف الاختبار، مدريد', duration: 45}});
  const item = list.items[0];
  store.writeWishlistEvidence('trip-605', item.id, evidence);
  const current = store.get('trip-605');
  const next = structuredClone(current);
  next.days[1].activities.unshift({id: 'w-placed', title: item.title, place: item.place, start: 615, duration: 45});
  const proposal = {baseRevision: current.revision, next, issues: [], affected: ['d2'], wishlistItemId: item.id, wishlistPlacement:{dayId:'d2', activityId:'w-placed', evidenceFingerprint:wishlistEvidenceFingerprint(evidence)}};
  const selection = routeReviewTemplate(current, proposal);
  delete selection.canApprove;
  for (const d of selection.days) d.stops.forEach((stop, i) => { stop.placeId = 'place_' + d.dayId + '_' + i; stop.confirmed = true; });
  const routeReviews = createRouteReviews({clock: () => now, route: async () => walk});
  const review = await routeReviews.review(current, 'p1', proposal, selection, {env: {}});
  assert.equal(review.canApprove, true);
  const input = {reviewId: review.reviewId, requestId: UUID, baseRevision: current.revision, wishlistRevision: list.revision};
  return {store, routeReviews, current, proposal, item, input, list};
}
const approve = (s, extra = {}) => approveFromWishlist({store: s.store, routeReviews: s.routeReviews, trip: s.store.get('trip-605'), proposalId: 'p1', proposal: s.proposal, input: s.input, now, ...extra});
const snapshot = s => ({rev: s.store.get('trip-605').revision, wish: s.store.readWishlist('trip-605'), ev: s.store.readWishlistEvidence('trip-605', s.item.id)});

test('one approval saves the schedule, removes only that wish and its evidence, and validates against the contract', async t => {
  const s = await setup(t);
  const reply = approve(s);
  assert.deepEqual(validateAgainst('RouteReviewedSaveWishlistProposed', reply), []);
  assert.deepEqual([reply.trip.revision, reply.wishlistRevision, reply.removedWishlistItemId, reply.requestId], [2, 2, s.item.id, UUID]);
  const after = snapshot(s);
  assert.equal(after.rev, 2);
  assert.deepEqual(after.wish.items, []);
  assert.equal(after.ev, null);
  const acts = s.store.get('trip-605').days[1].activities;
  assert.ok(acts.some(a => a.title === 'متحف الاختبار' && a.start === 615));
  assert.ok(acts.some(a => a.id === 'fixed-1' && a.start === 870), 'the protected appointment stays');
});

test('a lost reply is recovered by resending the same body: same answer, no second save', async t => {
  const s = await setup(t);
  const first = approve(s);
  const again = approve(s);
  assert.deepEqual(again, first);
  assert.equal(s.store.get('trip-605').revision, 2);
  assert.equal(s.store.readWishlist('trip-605').revision, 2);
});

test('the same requestId with another body is REQUEST_MISMATCH, even after save', async t => {
  const s = await setup(t);
  approve(s);
  assert.throws(() => approve(s, {input: {...s.input, wishlistRevision: s.input.wishlistRevision + 1}}), e => e.code === 'REQUEST_MISMATCH' && e.status === 409);
  assert.throws(() => approve(s, {proposalId: 'p2'}), e => e.code === 'REQUEST_MISMATCH');
});

test('stale revisions or a missing wish are 409 and change nothing', async t => {
  const s = await setup(t);
  const before = snapshot(s);
  assert.throws(() => approve(s, {input: {...s.input, wishlistRevision: 0}}), e => e.code === 'STALE_REVISION');
  assert.throws(() => approve(s, {input: {...s.input, baseRevision: 0}}), e => e.code === 'STALE_REVISION');
  assert.throws(() => approve(s, {proposal: {...s.proposal, wishlistItemId: 'gone'}}), e => e.code === 'STALE_REVISION');
  assert.deepEqual(snapshot(s), before);
});

test('changed hours or a failure inside the transaction keep everything as it was', async t => {
  const s = await setup(t);
  const before = snapshot(s);
  const changed = {...evidence, version:2, windows:[{date:'2027-01-02', start:650, end:700}]};
  s.store.writeWishlistEvidence('trip-605', s.item.id, changed);
  assert.throws(() => approve(s), e => e.code === 'EVIDENCE_CHANGED' && e.status === 409);
  assert.deepEqual(snapshot(s), {...before, ev:changed});
  s.store.writeWishlistEvidence('trip-605', s.item.id, evidence);
  const broken = {...s.store, insertWishlistReceiptInTransaction: () => { throw new Error('disk full'); }};
  assert.throws(() => approveFromWishlist({store: broken, routeReviews: s.routeReviews, trip: s.store.get('trip-605'), proposalId: 'p1', proposal: s.proposal, input: s.input, now}), /disk full/);
  assert.deepEqual(snapshot(s), before, 'schedule, wish and evidence are rolled back together');
});

test('the body is closed and the receipt is kept until the trip ends plus 30 days', () => {
  const ok = {reviewId: 'r', requestId: UUID, baseRevision: 1, wishlistRevision: 1};
  assert.deepEqual(validateRouteApproveWishlist(ok), ok);
  for (const bad of [{...ok, extra: 1}, {...ok, requestId: 'x'}, {...ok, reviewId: ''}, {...ok, baseRevision: -1}, {reviewId: 'r'}]) {
    assert.throws(() => validateRouteApproveWishlist(bad), e => e.code === 'PLACEMENT_INPUT_INVALID' && e.status === 400);
  }
  assert.equal(new Date(receiptExpiry(initial())).toISOString(), '2027-02-01T23:00:00.000Z');
});


test('an unbound or changed placement option cannot be saved even with a route review', async t => {
  const s = await setup(t);
  const before = snapshot(s);
  const {wishlistPlacement, ...unbound} = s.proposal;
  assert.throws(() => approve(s, {proposal:unbound}), e => e.code === 'EVIDENCE_CHANGED');
  const next = structuredClone(s.proposal.next);
  next.days[1].activities[0].start = 700;
  assert.throws(() => approve(s, {proposal:{...s.proposal, next}}), e => e.code === 'EVIDENCE_CHANGED');
  assert.deepEqual(snapshot(s), before);
});

test('replacement of the evidence just before the schedule transaction rolls back approval', async t => {
  const s = await setup(t);
  const before = snapshot(s);
  const changed = {...evidence, version:2, windows:[{date:'2027-01-02', start:650, end:700}]};
  const racing = {...s.store, saveRouteReviewed:(...args) => {
    s.store.writeWishlistEvidence('trip-605', s.item.id, changed);
    return s.store.saveRouteReviewed(...args);
  }};
  assert.throws(() => approve(s, {store:racing}), e => e.code === 'EVIDENCE_CHANGED');
  assert.deepEqual(snapshot(s), {...before, ev:changed}, 'external evidence remains; schedule and wish do not change');
  assert.equal(s.store.findWishlistReceipt('trip-605', UUID, now), null);
});

test('receipt expires at the end of 30 local dates after the last trip day, including DST', () => {
  const cases = [
    ['2027-01-02','America/New_York','2027-02-02T05:00:00.000Z'],
    ['2027-01-02','Asia/Riyadh','2027-02-01T21:00:00.000Z'],
    ['2027-03-01','America/New_York','2027-04-01T04:00:00.000Z'],
    ['2027-02-11','America/Havana','2027-03-14T05:00:00.000Z'],
  ];
  for (const [date,zone,expiry] of cases) {
    assert.equal(new Date(receiptExpiry({days:[{date,zone}]})).toISOString(), expiry);
  }
});
