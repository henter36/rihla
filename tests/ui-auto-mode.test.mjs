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
