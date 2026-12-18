// #605: every synthetic example is validated against its proposed schema, plus the rules a schema
// cannot express (start < end, legImpact keys equal option ids, no options without evidence).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const ex = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/wishlist-placement.json', import.meta.url), 'utf8'));
const ok = (name, value) => assert.deepEqual(validateAgainst(name, value), [], name);
const bad = (name, value) => assert.notDeepEqual(validateAgainst(name, value), [], name + ' should reject');

test('the read with evidence validates, and the old Wishlist schema still rejects the evidence field', () => {
  ok('WishlistWithEvidenceProposed', ex.wishlistReadWithEvidence.response);
  bad('Wishlist', ex.wishlistReadWithEvidence.response);
  for (const item of ex.wishlistReadWithEvidence.response.items) {
    const {visitWindowEvidence, ...old} = item;
    ok('WishlistItem', old);
    for (const w of visitWindowEvidence?.windows ?? []) assert.ok(w.start < w.end);
  }
  bad('VisitWindowEvidenceProposed', {...ex.wishlistReadWithEvidence.response.items[0].visitWindowEvidence, windows: [{date: '2027-01-02', start: 1440, end: 1440}]});
});

test('placement bodies validate, and a mixed body with a candidate or windows is rejected', () => {
  ok('PlacementFromWishlistProposed', ex.placementFromWishlist.request);
  ok('PlacementFromWishlistProposed', ex.manualPlaceNeedsConsent.retryAfterTravelerChoice);
  bad('PlacementFromWishlistProposed', {...ex.placementFromWishlist.request, candidate: {}});
  bad('PlacementFromWishlistProposed', {...ex.placementFromWishlist.request, openingWindows: []});
  bad('PlacementFromWishlistProposed', {...ex.placementFromWishlist.request, locationConsent: false});
  bad('PlacementFromWishlistProposed', {...ex.placementFromWishlist.request, wishlistItemId: ''});
});

test('placement replies validate; legImpact keys equal option ids; no options without evidence', () => {
  for (const r of [ex.placementFromWishlist.response, ex.manualPlaceNeedsConsent.response]) {
    ok('PlacementOptionsWishlistProposed', r);
    const byText = (a, b) => a.localeCompare(b);
    assert.deepEqual(Object.keys(r.legImpact).sort(byText), r.options.map(o => o.optionId).sort(byText));
    if (['consent_required', 'refresh_failed'].includes(r.evidenceStatus)) assert.deepEqual(r.options, []);
  }
  bad('PlacementLegImpactProposed', {travelBeforeMinutes: 5, travelAfterMinutes: null, restBeforeMinutes: -10, restAfterMinutes: null});
  bad('PlacementLegImpactProposed', {travelBeforeMinutes: 5, travelAfterMinutes: null, restBeforeMinutes: 0});
});

test('route approve request and saved reply validate with a full synthetic trip', () => {
  ok('RouteApproveWishlistProposed', ex.routeApproveFromWishlist.request);
  ok('RouteReviewedSaveWishlistProposed', ex.routeApproveFromWishlist.response);
  const trip = ex.routeApproveFromWishlist.response.trip;
  const acts = trip.days.flatMap(d => d.activities);
  assert.ok(acts.some(a => a.fixed && a.start === 870), 'the protected appointment stays');
  assert.ok(acts.some(a => a.title === 'متحف الاختبار'), 'the placed wish is in the schedule');
  bad('RouteApproveWishlistProposed', {...ex.routeApproveFromWishlist.request, requestId: 'not-a-uuid'});
});

test('error bodies validate and keep the HTTP status outside the body', () => {
  const errors = [ex.routeApproveFromWishlist.sameIdOtherProposal, ex.errors.badBody, ex.errors.notOwned];
  for (const e of errors) {
    ok('WishlistPlacementErrorProposed', e.body);
    assert.equal(typeof e.httpStatus, 'number');
  }
  bad('WishlistPlacementErrorProposed', {code: 'REQUEST_MISMATCH', status: 409});
});
