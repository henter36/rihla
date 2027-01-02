// #312 (iPhone, 8 Dec): after approval the program showed «4 انتقالات بلا تحقق» with no durations.
// Owner decision (2026-12-09): a limited automatic check for today and tomorrow. Real loopback HTTP
// with synthetic maps; the app's own API source and models. Nothing is saved by the check.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {createOwnedSessionFixture} from '../server/owned-session-fixture.mjs';
const require = createRequire(import.meta.url);
const rck = require('../mobile/ui/route-check-model.cjs');
const dm = require('../mobile/ui/day-model.cjs');
const em = require('../mobile/ui/edit-model.cjs');
const {createApiSource} = require('../mobile/ui/api-source.cjs');
const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const TODAY = '2027-01-02';
const trip = date => ({days: [{id: 'd1', date, zone: 'Europe/Madrid', startPlace: 'fixture-base', endPlace: 'fixture-base', start: 540, end: 1080, mode: 'walk', activities: [{id: 'a1', title: 'Park', place: 'fixture-park', start: 600, duration: 30}, {id: 'a2', title: 'Museum', place: 'fixture-museum', start: 780, duration: 60}]}]});

async function setup(t) {
  const f = createOwnedSessionFixture({syntheticMaps: true, planningClock: () => Date.parse(TODAY + 'T06:00:00Z')});
  f.server.listen(0, '127.0.0.1');
  await once(f.server, 'listening');
  t.after(() => new Promise(resolve => f.server.close(resolve)));
  const [a] = f.accounts, base = 'http://127.0.0.1:' + f.server.address().port;
  const calls = [];
  const fetcher = (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    return fetch(url, init);
  };
  const source = createApiSource({base, token: a.token, fetcher});
  return {source, calls};
}
// Same paths as AppShell.editApi.
const editApi = (source, tripId) => ({
  propose: body => source.post(`/trips/${tripId}/proposals`, body),
  template: pid => source.get(`/trips/${tripId}/proposals/${pid}/route-review`),
  review: (pid, selection) => source.post(`/trips/${tripId}/proposals/${pid}/route-review`, selection),
});
// The traveler's first approval: places chosen once, transitions reviewed and saved.
async function approveOnce(source, tripId) {
  const api = editApi(source, tripId);
  const p = await api.propose({kind: 'delay', day: 'd1', minutes: 0});
  const t = await api.template(p.id);
  let sel = em.routeSelection(t);
  for (const [i, s] of t.days[0].stops.entries()) {
    const found = await source.post('/places/preview', {query: s.label});
    sel = em.changedStop(sel, 0, i, found.places[0].placeId, true);
  }
  const r = await api.review(p.id, sel);
  await source.post(`/trips/${tripId}/proposals/${p.id}/route-approve`, {reviewId: r.reviewId});
}

test('after approval, opening today checks the day once with the saved places: durations shown, nothing saved or searched', async t => {
  const {source, calls} = await setup(t);
  const {trip: saved} = await source.post('/trips', trip(TODAY));
  await approveOnce(source, saved.id);
  const model = await source.get(`/trips/${saved.id}/model`);
  const before = dm.dayProgramView({model, dayId: 'd1', today: TODAY});
  assert.match(before.warning, /3 انتقالات بلا تحقق من المسار/, 'the iPhone symptom, reproduced');
  assert.equal(rck.autoCheckable(model, 'd1', TODAY), true);

  calls.length = 0;
  const check = await rck.runCheck(editApi(source, saved.id), model, 'd1');
  assert.equal(check.state, 'done');
  assert.deepEqual(calls.map(c => c.replace(/[0-9a-f-]{36}/g, ':id')), [
    'POST /trips/:id/proposals',
    'GET /trips/:id/proposals/:id/route-review',
    'POST /trips/:id/proposals/:id/route-review',
  ], 'no place search, no approval');
  const view = rck.withCheck(before, check);
  const legs = view.items.filter(i => i.type === 'leg');
  assert.equal(legs.length, 3);
  assert.ok(legs.every(l => Number.isInteger(l.minutes) && l.status === null), 'every leg shows its duration');
  assert.deepEqual([view.warning, view.warningTone], [rck.TEXT.done, 'info']);
  const after = await source.get(`/trips/${saved.id}/model`);
  assert.equal(after.revision, model.revision, 'the program is unchanged');
});

test('a stop without a saved place is not searched automatically: the day keeps the button', async t => {
  const {source, calls} = await setup(t);
  const {trip: saved} = await source.post('/trips', trip(TODAY));
  const model = await source.get(`/trips/${saved.id}/model`);
  calls.length = 0;
  const check = await rck.runCheck(editApi(source, saved.id), model, 'd1');
  assert.deepEqual(check, {state: 'skipped'});
  assert.ok(!calls.some(c => c.startsWith('POST') && (c.includes('/places/preview') || c.endsWith('/route-review'))), 'no search and no review');
  const view = dm.dayProgramView({model, dayId: 'd1', today: TODAY});
  assert.equal(rck.withCheck(view, check), view, 'the original warning and «أعد حساب التنقل» stay');
});

test('only today and tomorrow, online days with something to check; once per trip revision and day', () => {
  const model = {revision: 4, days: [
    {id: 'd0', date: '2027-01-01', items: [{kind: 'transition', from: 'A', to: 'B', status: 'route_review_required'}]},
    {id: 'd1', date: TODAY, items: [{kind: 'transition', from: 'A', to: 'B', status: 'route_review_required'}]},
    {id: 'd2', date: '2027-01-03', items: [{kind: 'transition', from: 'A', to: 'B', status: 'route_review_required'}]},
    {id: 'd3', date: '2027-01-04', items: [{kind: 'transition', from: 'A', to: 'B', status: 'route_review_required'}]},
    {id: 'd4', date: '2027-01-03', items: [{kind: 'transition', from: 'A', to: 'A', status: 'same_label_identity_unchecked'}]},
    {id: 'd5', date: TODAY, items: [{kind: 'transition', from: 'A', to: 'B', verified: true}]},
  ]};
  assert.deepEqual(model.days.map(d => rck.autoCheckable(model, d.id, TODAY)), [false, true, true, false, false, false]);
  assert.equal(rck.autoCheckable(model, 'd1', null), false);
  assert.equal(rck.checkKey('t1', model, 'd1'), 't1|4|d1');
});

test('what the traveler reads while checking, when a leg does not fit, and when the check fails', () => {
  const view = {empty: false, warning: 'x', items: [{type: 'leg', id: 'L1', minutes: null, status: 'غير متحقق'}, {type: 'leg', id: 'L2', minutes: null, status: 'غير متحقق'}]};
  assert.deepEqual([rck.withCheck(view, {state: 'checking'}).warning, rck.withCheck(view, {state: 'checking'}).warningTone], [rck.TEXT.checking, 'info']);
  assert.equal(rck.withCheck(view, {state: 'blocked'}).warning, rck.TEXT.blocked);
  assert.equal(rck.withCheck(view, {state: 'failed'}).warning, rck.TEXT.failed);
  assert.equal(rck.withCheck(view, null), view);
  const partial = rck.withCheck(view, {state: 'done', minutes: {L1: 12}});
  assert.deepEqual(partial.items.map(i => [i.minutes, i.status]), [[12, null], [null, 'غير متحقق']]);
  assert.match(partial.warning, /انتقال واحد لم يُتحقق منه/);
  assert.doesNotMatch(rck.TEXT.done + rck.TEXT.checking, /مؤكد|مضمون/, 'an estimate is never called a guarantee');
});

test('a blocked review is reported, other errors surface as a failed check', async () => {
  const model = {revision: 1, days: [{id: 'd1', date: TODAY, items: [{kind: 'transition', from: 'A', to: 'B'}]}]};
  const template = {days: [{dayId: 'd1', stops: [{id: '$start', label: 'A', savedPlaceId: 'p1'}, {id: '$end', label: 'B', savedPlaceId: 'p2'}], legs: []}]};
  const api = review => ({propose: async () => ({id: 'p', next: {days: []}}), template: async () => template, review});
  assert.deepEqual(await rck.runCheck(api(async () => { throw Object.assign(new Error('x'), {body: {status: 'route_review_blocked'}}); }), model, 'd1'), {state: 'blocked'});
  await assert.rejects(rck.runCheck(api(async () => { throw Object.assign(new Error('x'), {status: 503}); }), model, 'd1'));
});

test('wiring: the program day uses the check; a visit, a flow or offline stops it; the banner tone follows', () => {
  const shell = read('mobile/ui/AppShell.js');
  assert.match(shell, /const routeCheck=useRouteCheck\(routeCheckTarget\(program,source,today,!offline&&!\(sheet\|\|placing\|\|editFlow\)\),today\);/);
  assert.match(shell, /if\(!idle\|\|!program\|\|program\.visit\|\|rv\.fromTripModel\(program\.model\)\)return null;/);
  assert.match(shell, /<DayScreen view=\{rck\.withCheck\(dm\.dayProgramView\(\{model:program\.model,dayId:program\.dayId,today\}\),routeCheck\)\}/);
  assert.match(read('mobile/ui/screens/DayScreen.js'), /<Banner text=\{view\.warning\} tone=\{view\.warningTone\}\/>/);
  const hook = read('mobile/ui/use-route-check.js');
  assert.match(hook, /started\.current\.has\(key\)/, 'once per key, never retried automatically');
  assert.match(hook, /\.catch\(\(\) => put\(\{state: 'failed'\}\)\)/);
});
