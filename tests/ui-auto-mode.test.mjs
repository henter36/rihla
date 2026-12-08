import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import am from '../mobile/ui/auto-mode.cjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const template = {days: [{dayId: 'd1', stops: [{id: '$start', label: 'الفندق'}, {id: 'a1', label: 'المتحف'}], legs: [{transitionId: 't1', from: '$start', to: 'a1'}, {transitionId: 't2', from: 'a1', to: '$start'}]}]};
const selection = {fingerprint: 'f', days: [{dayId: 'd1', stops: [], legs: [{transitionId: 't1', mode: 'walk'}, {transitionId: 't2', mode: 'walk'}]}]};
const blocked = (id, mode, alt) => ({status: 'route_review_blocked', canApprove: false, issues: [{dayId: 'd1', transitionId: id, code: 'ROUTE_ARRIVAL_CONFLICT'}],
  modeComparison: {dayId: 'd1', transitionId: id, selectedMode: mode, departure: 540, deadline: 570, selectedArrival: 600, canApprove: false, note: '', alternative: alt}});
const fits = {mode: 'transit', status: 'provider_estimate', fitsWindow: true, arrival: 560};
const ready = {status: 'route_review_ready', canApprove: true, reviewId: 'r1'};

test('a leg that does not fit is switched to the fitting mode and reviewed again, without asking', async () => {
  const sent = [];
  const review = async s => { sent.push(s.days[0].legs.map(l => l.mode).join(',')); return sent.length === 1 ? blocked('t1', 'walk', fits) : ready; };
  const r = await am.reviewFitting(review, selection);
  assert.equal(r.result.status, 'route_review_ready');
  assert.deepEqual(sent, ['walk,walk', 'transit,walk']);
  assert.deepEqual(r.changes, [{dayId: 'd1', transitionId: 't1', from: 'walk', to: 'transit'}]);
  assert.equal(am.changeText(r.changes[0], template), 'اخترنا النقل العام بدل المشي في «الفندق ← المتحف» لأن المشي لا يصل في الوقت.');
  assert.equal(selection.days[0].legs[0].mode, 'walk', 'the input selection is not mutated');
});

test('a thrown blocked review is handled the same; several legs are fixed one by one', async () => {
  let n = 0;
  const review = async s => {
    n++;
    if (s.days[0].legs[0].mode === 'walk') throw Object.assign(new Error('blocked'), {body: blocked('t1', 'walk', fits)});
    if (s.days[0].legs[1].mode === 'walk') return blocked('t2', 'walk', fits);
    return ready;
  };
  const r = await am.reviewFitting(review, selection);
  assert.equal(r.result.status, 'route_review_ready');
  assert.equal(n, 3);
  assert.equal(r.changes.length, 2);
});

test('no switch without a provider estimate that fits; a leg is never switched twice; other errors pass through', async () => {
  for (const alt of [{...fits, fitsWindow: false}, {...fits, status: 'not_checked'}, {...fits, status: 'unavailable'}, {...fits, mode: 'car'}, {...fits, mode: 'walk'}]) {
    const r = await am.reviewFitting(async () => blocked('t1', 'walk', alt), selection);
    assert.equal(r.result.status, 'route_review_blocked');
    assert.deepEqual(r.changes, []);
  }
  let calls = 0;
  const flip = async s => { calls++; const m = s.days[0].legs[0].mode; return blocked('t1', m, {...fits, mode: m === 'walk' ? 'transit' : 'walk'}); };
  const r = await am.reviewFitting(flip, selection);
  assert.equal(calls, 2, 'switched once, then the blocked result is shown');
  assert.equal(r.result.status, 'route_review_blocked');
  await assert.rejects(am.reviewFitting(async () => { throw Object.assign(new Error('x'), {status: 500}); }, selection), /x/);
});

test('both flows review through the fitting step and show what changed; saving stays explicit', () => {
  const nt = read('mobile/ui/screens/NewTripFlow.js'), ef = read('mobile/ui/screens/EditFlow.js');
  for (const src of [nt, ef]) {
    assert.match(src, /am\.reviewFitting\(/);
    assert.match(src, /modeNotes\.map\(t=><Banner key=\{t\} tone="info" text=\{t\}\/>\)/);
  }
  assert.match(nt, /disabled=\{busy\|\|!accepted\} onPress=\{approve\}/);
});

test('against the real route review: the comparison is requested, the late walk is switched to transit, and the review is ready', async () => {
  const {createRouteReviews, routeReviewTemplate} = await import('../server/route-review.mjs');
  const em = (await import('../mobile/ui/edit-model.cjs')).default;
  const date = '2027-01-02', now = Date.parse('2027-01-02T07:00:00Z');
  const trip = {id: 'trip', revision: 1, days: [{id: 'd1', date, zone: 'Europe/Madrid', start: 540, end: 780, startPlace: 'Base', endPlace: 'Museum', mode: 'walk',
    activities: [{id: 'a', title: 'Park', place: 'Park', start: 570, duration: 30}, {id: 'b', title: 'Museum', place: 'Museum', start: 660, duration: 30, fixed: true}]}], routes: []};
  const proposal = {baseRevision: 1, next: trip, issues: [], affected: ['d1']};
  const template = routeReviewTemplate(trip, proposal);
  let selection = em.routeSelection(template);
  selection.days[0].stops.forEach((st, i) => { selection = em.changedStop(selection, 0, i, st.label, true); });
  const calls = [];
  const service = createRouteReviews({clock: () => now, route: async input => {
    calls.push(input.mode);
    if (input.mode === 'walk') return {status: 'provider_response', source: 'Google Maps', durationMinutes: 50};
    const depart = Date.parse(input.departureTime);
    return {status: 'provider_response', source: 'Google Maps', durationMinutes: 15, legs: [{steps: [{travelMode: 'TRANSIT', transitDetails: {stopDetails: {departureStop: {name: 'A'}, arrivalStop: {name: 'B'}, departureTime: new Date(depart + 60000).toISOString(), arrivalTime: new Date(depart + 900000).toISOString()}, transitLine: {nameShort: 'T1'}}}]}]};
  }});
  const r = await am.reviewFitting(s => service.review(trip, 'p', proposal, s, {env: {}}), selection);
  assert.ok(r.changes.length >= 1, 'at least the first late walk was switched');
  assert.equal(r.changes[0].from, 'walk');
  assert.equal(r.changes[0].to, 'transit');
  assert.equal(r.result.canApprove, true, JSON.stringify(r.result.issues ?? []));
  assert.ok(r.result.reviewId, 'a real review reference, approval still explicit');
  assert.equal(r.exhausted, false);
  assert.ok(calls.includes('transit'), 'the comparison was asked for');
  assert.equal(trip.days[0].activities[0].start, 570, 'nothing in the trip changed');
});

test('the limit is said as such, not as «no solution»', async () => {
  const sel = {fingerprint: 'f', days: [{dayId: 'd1', stops: [], legs: Array.from({length: 10}, (_, i) => ({transitionId: 't' + i, mode: 'walk'}))}]};
  let n = 0;
  const r = await am.reviewFitting(async s => { const l = s.days[0].legs.find(x => x.mode === 'walk'); n++; return blocked(l.transitionId, 'walk', fits); }, sel, 3);
  assert.equal(r.changes.length, 3);
  assert.equal(r.exhausted, true);
  assert.equal(n, 4);
  assert.match(am.EXHAUSTED(3), /بدّلنا وسيلة 3 انتقالات/);
});
