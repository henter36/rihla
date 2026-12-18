// #605 UI: «جد له وقتًا» from the wishlist by id (contract #682), on the preview mock. Synthetic only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {validateAgainst} from './helpers/contract-schema.mjs';

const require = createRequire(import.meta.url);
const wm = require('../mobile/ui/wishlist-model.cjs');
const plm = require('../mobile/ui/placement-model.cjs');
const {createWishlistPlacementPreview, slots} = require('../mobile/ui/preview-wishlist-placement.cjs');
const pe = require('../mobile/ui/preview-edits.cjs');
const model0 = JSON.parse(readFileSync(new URL('../contracts/examples/current/trip-model.json', import.meta.url), 'utf8'));
const wishlist0 = JSON.parse(readFileSync(new URL('../contracts/examples/proposed/wishlist.json', import.meta.url), 'utf8'));
const saved = JSON.parse(readFileSync(new URL('../contracts/examples/current/edit-route-saved.json', import.meta.url), 'utf8'));
const UUID = 'c260edef-c136-44fd-83ae-24e6f2ae2161';

function preview() {
  const state = {model: structuredClone(model0), wishlist: structuredClone(wishlist0), proposals: {}};
  const p = createWishlistPlacementPreview({getModel: () => state.model, setModel: m => { state.model = m; }, getWishlist: () => state.wishlist, setWishlist: w => { state.wishlist = w; }, apply: pe.apply});
  return {state, p, body: (id, extra = {}) => ({baseRevision: state.model.revision, wishlistRevision: state.wishlist.revision, wishlistItemId: id, ...extra})};
}

test('the request carries ids and revisions only, and consent only when given', () => {
  const item = wishlist0.items[0];
  const req = wm.toPlacementRequest(item, {baseRevision: 2, wishlistRevision: 2});
  assert.deepEqual(req, {baseRevision: 2, wishlistRevision: 2, wishlistItemId: 'w-1'});
  assert.deepEqual(validateAgainst('PlacementFromWishlistProposed', req), []);
  assert.deepEqual(validateAgainst('PlacementFromWishlistProposed', wm.toPlacementRequest(item, {baseRevision: 2, wishlistRevision: 2}, true)), []);
  assert.equal('openingWindows' in req || 'candidate' in req, false);
});

test('preview replies follow the contract; the suggested time comes first and the rest are under «أوقات أخرى»', () => {
  const {p, body, state} = preview();
  const r = p.options(body('w-1'));
  assert.deepEqual(validateAgainst('PlacementOptionsWishlistProposed', r), []);
  assert.equal(r.evidenceStatus, 'fresh');
  assert.ok(r.options.length >= 2);
  const view = plm.wishlistPlacementView({result: r, model: state.model, item: wishlist0.items[0]});
  assert.equal(view.options.length, 1);
  assert.equal(view.options[0].badge, 'مقترح');
  assert.equal(view.more.length, r.options.length - 1);
  assert.match(view.note, /لا تضمن توفر التذاكر/);
  assert.ok(view.options[0].impact.some(l => /الانتقال قبله غير معروف/.test(l.text)), 'unknown travel is said, not zero');
  assert.ok(!view.options[0].impact.some(l => /\b0 دقيقة/.test(l.text)));
});

test('every offered time is inside the visit hours and never overlaps an activity', () => {
  const {p, body, state} = preview();
  const r = p.options(body('w-1'));
  for (const o of r.options) {
    assert.ok(o.start >= 600 && o.end <= 1020, 'inside the synthetic 10:00–17:00 window');
    const day = state.model.days.find(d => d.id === o.dayId);
    for (const i of day.items.filter(x => x.kind !== 'transition')) assert.ok(o.end <= i.start || o.start >= i.start + i.duration);
  }
  assert.deepEqual(slots({start: 540, end: 1110, items: [{kind: 'activity', start: 600, duration: 420}]}, {start: 600, end: 1020}, 60), []);
});

test('a wish without hours asks consent first; the view offers no time and no approve', () => {
  const {p, body, state} = preview();
  const r = p.options(body('w-2'));
  assert.deepEqual(validateAgainst('PlacementOptionsWishlistProposed', r), []);
  assert.deepEqual([r.evidenceStatus, r.options], ['consent_required', []]);
  const view = plm.wishlistPlacementView({result: r, model: state.model, item: wishlist0.items[1]});
  assert.ok(view.consent);
  assert.match(view.consent.text, /لهذا المكان وحده/);
  assert.deepEqual(view.options, []);
  const after = p.options(body('w-2', {locationConsent: true}));
  assert.equal(after.evidenceStatus, 'refreshed');
  assert.equal(plm.wishlistPlacementView({result: after, model: state.model, item: wishlist0.items[1]}).evidence, 'تحققنا من ساعات الزيارة الآن.');
});

test('no option and failed checks invent no time and say the wish stays', () => {
  const item = {title: 'متحف', place: 'متحف', duration: 60};
  for (const result of [
    {evidenceStatus: 'refresh_failed', options: [], legImpact: {}, infeasible: {code: 'OPENING_WINDOWS_UNKNOWN', text: 'x'}},
    {evidenceStatus: 'fresh', options: [], legImpact: {}, infeasible: {code: 'NO_SLOT', text: 'x'}},
    {evidenceStatus: 'fresh', options: [], legImpact: {}, infeasible: {code: 'OPENING_WINDOWS_UNKNOWN', text: 'x'}},
  ]) {
    const v = plm.wishlistPlacementView({result, model: model0, item});
    assert.deepEqual(v.options, []);
    assert.match(v.infeasible, /لم نخترع وقتًا، وبقي في قائمة رغباتك/);
  }
});

test('stale revisions or an unknown wish are refused before any time is computed', () => {
  const {p, body} = preview();
  assert.throws(() => p.options(body('w-9')), e => e.status === 404 && e.code === 'NOT_FOUND');
  assert.throws(() => p.options(body('w-1', {wishlistRevision: 1})), e => e.status === 409 && e.code === 'STALE_REVISION');
});

test('approve saves and removes the wish once; the same body recovers the reply; another body is a mismatch', () => {
  const {p, body, state} = preview();
  const r = p.options(body('w-1'));
  const prop = p.propose(r.options[0].optionId, {baseRevision: state.model.revision}, (id, v) => { state.proposals[id] = v; });
  assert.equal(prop.wishlistItemId, 'w-1');
  const approveBody = {reviewId: 'rv-1', requestId: UUID, baseRevision: state.model.revision, wishlistRevision: state.wishlist.revision};
  assert.deepEqual(validateAgainst('RouteApproveWishlistProposed', approveBody), []);
  const reply = p.approve(prop.id, approveBody, state.proposals[prop.id], structuredClone(saved));
  assert.equal(wm.isOwnReceipt(reply, {...approveBody, tripId: r.tripId, wishItemId: prop.wishlistItemId}), true);
  assert.deepEqual([reply.removedWishlistItemId, reply.wishlistRevision, reply.requestId], ['w-1', 3, UUID]);
  assert.deepEqual(state.wishlist.items.map(i => i.id), ['w-2']);
  const titles = state.model.days.flatMap(d => d.items.map(i => i.title));
  assert.equal(titles.filter(t => t === 'متحف الألعاب').length, 1);
  assert.deepEqual(p.approve(prop.id, approveBody, null, structuredClone(saved)), reply, 'lost reply: same answer, no second save');
  assert.equal(state.model.days.flatMap(d => d.items.map(i => i.title)).filter(t => t === 'متحف الألعاب').length, 1);
  assert.throws(() => p.approve(prop.id, {...approveBody, reviewId: 'rv-2'}, null, saved), e => e.code === 'REQUEST_MISMATCH');
  assert.equal(p.approve(prop.id, {reviewId: 'rv-1'}, null, saved), undefined, 'the old body shape is left to the old path');
});

test('with no time found, other wishes are offered as alternatives; none while a time exists', () => {
  const {p, body, state} = preview();
  const blocked = p.options(body('w-2', {locationConsent: true}));
  assert.deepEqual([blocked.evidenceStatus, blocked.options, blocked.infeasible.code], ['refreshed', [], 'NO_SLOT']);
  const v = plm.wishlistPlacementView({result: blocked, model: state.model, item: wishlist0.items[1], wishlist: state.wishlist});
  assert.match(v.infeasible, /بقي في قائمة رغباتك/);
  assert.deepEqual(v.alternatives.map(a => a.id), ['w-1'], 'the current wish is not its own alternative');
  const ok = p.options(body('w-1'));
  assert.deepEqual(plm.wishlistPlacementView({result: ok, model: state.model, item: wishlist0.items[0], wishlist: state.wishlist}).alternatives, []);
  const fresh = preview();
  const consent = plm.wishlistPlacementView({result: fresh.p.options(fresh.body('w-2')), model: fresh.state.model, item: wishlist0.items[1], wishlist: fresh.state.wishlist});
  assert.deepEqual([Boolean(consent.consent), consent.alternatives], [true, []], 'no alternatives before the traveler allows the check');
});

test('only the latest request changes the sheet: reversed replies and a closed sheet are ignored', async () => {
  const gate = wm.latestGate();
  const shown = [];
  const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
  const ask = (id, reply) => { const current = gate.start(); return reply.promise.then(r => { if (current()) shown.push(id + ':' + r); }); };
  const a = deferred(), b = deferred();
  const pa = ask('A', a), pb = ask('B', b);
  b.resolve('ok'); await pb;
  a.resolve('ok'); await pa;
  assert.deepEqual(shown, ['B:ok'], 'A arrived last but B was the latest request');
  const c = deferred(), d = deferred();
  const pc = ask('C', c), pd = ask('D', d);
  d.resolve('ok'); c.resolve('ok'); await Promise.all([pc, pd]);
  assert.deepEqual(shown, ['B:ok', 'D:ok'], 'two alternatives with reversed replies');
  const e = deferred();
  const pe2 = ask('E', e);
  gate.cancel();
  e.resolve('refreshed'); await pe2;
  assert.deepEqual(shown, ['B:ok', 'D:ok'], 'closed before the reply: nothing reopens');
});

test('a reply must match the trip, wish and both revisions', () => {
  const asked = {tripId: 'trip-A', baseRevision: 2, wishlistRevision: 2};
  const item = {id: 'w-1'};
  const good = {...asked, wishlistItemId: item.id};
  assert.equal(wm.answersRequest(good, item, asked), true);
  for (const change of [{tripId: 'trip-B'}, {tripId: undefined}, {baseRevision: 1}, {wishlistItemId: 'w-2'}, {wishlistRevision: 3}]) {
    assert.equal(wm.answersRequest({...good, ...change}, item, asked), false);
  }
});

test('legacy replies and errors respect newer choices, cancellation and trip identity', async () => {
  const gate = wm.latestGate(), shown = [], errors = [];
  const asked = {tripId: 'trip-A', baseRevision: 2};
  function ask(title) {
    const pending = Promise.withResolvers();
    const source = {post(path, payload) {
      assert.equal(path, '/trips/trip-A/placement-options');
      assert.deepEqual(payload, {baseRevision: 2, candidate: {title}});
      return pending.promise;
    }};
    const done = wm.legacyPlacement(source, {title}, asked, gate.start(),
      result => shown.push(result), e => errors.push(e.message));
    return {...pending, done};
  }
  const a = ask('A'), b = ask('B');
  b.resolve({...asked, options: ['B']});
  await b.done;
  a.resolve({...asked, options: ['A']});
  await a.done;
  const c = ask('C');
  gate.cancel();
  c.resolve(asked);
  await c.done;
  const d = ask('D');
  gate.cancel();
  d.reject(new Error('stale'));
  await d.done;
  const e = ask('E');
  e.resolve({...asked, tripId: 'trip-B'});
  await e.done;
  const f = ask('F');
  f.reject(new Error('current'));
  await f.done;
  assert.deepEqual(shown, [{...asked, options: ['B']}]);
  assert.deepEqual(errors, [wm.PLACEMENT_CHANGED, 'current']);
});

test('only this attempt\'s receipt counts as saved', () => {
  const expected = {tripId: 'trip-ist', baseRevision: 2, requestId: UUID, wishItemId: 'w-1', wishlistRevision: 2};
  const good = {status: 'schedule_saved_after_route_review', trip: {id: 'trip-ist', revision: 3}, requestId: UUID, wishlistRevision: 3, removedWishlistItemId: 'w-1'};
  assert.equal(wm.isOwnReceipt(good, expected), true);
  for (const bad of [{...good, trip: {id: 'trip-B', revision: 3}},
    ...[0, 1, 2, 2.5].map(revision => ({...good, trip: {...good.trip, revision}})),
    {...good, requestId: '00000000-0000-4000-8000-000000000001'}, {...good, removedWishlistItemId: 'w-2'}, {...good, wishlistRevision: 2},
    {status: 'schedule_saved_after_route_review', trip: {id: 'trip-ist', revision: 3}}, null, {...good, trip: null}]) {
    assert.equal(wm.isOwnReceipt(bad, expected), false);
  }
  assert.match(wm.RECEIPT_UNCLEAR, /نسترجع نتيجة الطلب نفسه/);
});
